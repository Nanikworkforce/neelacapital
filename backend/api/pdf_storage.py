"""
Fast helpers for reading lease / template PDFs from storage.

Cloudinary multi-variant probing used to dominate lease preview + signing latency.
Prefer Django storage open first, then a short Cloudinary fallback.
"""
from __future__ import annotations

import logging
import threading
import time
from collections import OrderedDict

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

# Process-local LRU for hot lease PDFs (admin preview / tenant sign reloads).
_PDF_BYTE_CACHE: OrderedDict[str, bytes] = OrderedDict()
_PDF_CACHE_LOCK = threading.Lock()
_PDF_CACHE_MAX = 12


def _cache_key(name: str, extra: str = '') -> str:
    # Key by storage name only. Status used to be appended, which caused post-sign
    # previews to miss cache and sometimes re-fetch a stale draft PDF.
    return (name or '').lstrip('/')


def pdf_cache_get(name: str, extra: str = '') -> bytes | None:
    key = _cache_key(name, extra)
    if not key:
        return None
    with _PDF_CACHE_LOCK:
        data = _PDF_BYTE_CACHE.get(key)
        if data is None:
            return None
        _PDF_BYTE_CACHE.move_to_end(key)
        return data


def pdf_cache_set(name: str, data: bytes, extra: str = '') -> None:
    if not name or not data:
        return
    key = _cache_key(name, extra)
    with _PDF_CACHE_LOCK:
        _PDF_BYTE_CACHE[key] = data
        _PDF_BYTE_CACHE.move_to_end(key)
        while len(_PDF_BYTE_CACHE) > _PDF_CACHE_MAX:
            _PDF_BYTE_CACHE.popitem(last=False)


def pdf_cache_invalidate_prefix(name_prefix: str) -> None:
    if not name_prefix:
        return
    with _PDF_CACHE_LOCK:
        doomed = [k for k in _PDF_BYTE_CACHE if k.startswith(name_prefix) or name_prefix in k]
        for k in doomed:
            _PDF_BYTE_CACHE.pop(k, None)


def download_cloudinary_file(
    resource_path,
    resource_types=None,
    formats=None,
    *,
    timeout: float = 8.0,
    overall_deadline: float = 20.0,
):
    """
    Download a file from Cloudinary with short timeouts and few attempts.

    Returns bytes or None. Never spins for minutes on bad public_ids.
    """
    try:
        import cloudinary
        import cloudinary.api
        import cloudinary.utils
    except Exception as e:
        logger.warning('Cloudinary SDK unavailable: %s', e)
        return None

    try:
        clean_path = (resource_path or '').lstrip('/').replace('\\', '/')
        if not clean_path:
            return None

        if hasattr(settings, 'CLOUDINARY_STORAGE') and settings.CLOUDINARY_STORAGE.get('CLOUD_NAME'):
            if not cloudinary.config().api_secret:
                cloudinary.config(
                    cloud_name=settings.CLOUDINARY_STORAGE['CLOUD_NAME'],
                    api_key=settings.CLOUDINARY_STORAGE['API_KEY'],
                    api_secret=settings.CLOUDINARY_STORAGE['API_SECRET'],
                )

        candidates = []
        # Historical bug: FileField max_length=100 truncated "...pdf" to "...p".
        repaired = f'{clean_path}df' if clean_path.lower().endswith('.p') else None
        for pid in (
            clean_path,
            repaired,
            clean_path[:-4] if clean_path.lower().endswith('.pdf') else f'{clean_path}.pdf',
            clean_path[6:] if clean_path.startswith('media/') else f'media/{clean_path}',
        ):
            if pid and pid not in candidates:
                candidates.append(pid)

        # Signed leases may land as raw or image depending on the uploader path.
        resource_types = resource_types or ['raw', 'image']
        formats = formats or ['pdf', '']
        delivery_types = ['upload', 'authenticated']

        started = time.monotonic()

        def remaining() -> float:
            return max(0.5, overall_deadline - (time.monotonic() - started))

        def _private_download(public_id: str, resource_type: str, file_format: str, delivery_type: str):
            if not hasattr(cloudinary.utils, 'private_download_url'):
                return None
            # public_ids that already end in .pdf need an empty format; "pdf" doubles the suffix.
            fmt = '' if (not file_format or public_id.lower().endswith('.pdf')) else file_format
            download_url = cloudinary.utils.private_download_url(
                public_id,
                fmt,
                resource_type=resource_type,
                type=delivery_type,
                attachment=False,
            )
            response = requests.get(download_url, timeout=min(timeout, remaining()))
            if response.status_code == 200 and response.content:
                return response.content
            return None

        # 1) Prefer authenticated private download — unsigned secure_url often 401s on this cloud.
        for public_id in candidates[:4]:
            if remaining() < 1:
                break
            for resource_type in resource_types[:2]:
                for file_format in formats[:2]:
                    for delivery_type in delivery_types:
                        if remaining() < 1:
                            break
                        try:
                            data = _private_download(
                                public_id, resource_type, file_format, delivery_type
                            )
                            if data:
                                logger.info(
                                    'Downloaded Cloudinary file via private %s/%s: %s',
                                    resource_type,
                                    delivery_type,
                                    public_id,
                                )
                                return data
                        except Exception as e:
                            logger.warning(
                                'Error with %s/%s/%s: %s',
                                public_id,
                                resource_type,
                                delivery_type,
                                e,
                            )
                            continue

        # 2) Admin API → secure_url (works only when the asset is publicly deliverable)
        for public_id in candidates[:3]:
            if remaining() < 1:
                break
            for resource_type in resource_types[:2]:
                try:
                    resource_info = cloudinary.api.resource(
                        public_id,
                        resource_type=resource_type,
                        type='upload',
                    )
                except Exception:
                    continue
                secure_url = resource_info.get('secure_url')
                if not secure_url:
                    continue
                try:
                    response = requests.get(secure_url, timeout=min(timeout, remaining()))
                    if response.status_code == 200 and response.content:
                        logger.info(
                            'Downloaded Cloudinary file via Admin API: %s (%s bytes)',
                            public_id,
                            len(response.content),
                        )
                        return response.content
                except Exception as e:
                    logger.warning('Admin API secure_url failed for %s: %s', public_id, e)

        logger.error(
            'All download methods failed for: %s (tried %s in %.1fs)',
            clean_path,
            candidates,
            time.monotonic() - started,
        )
        return None
    except Exception as e:
        logger.error('Error in download_cloudinary_file: %s', e, exc_info=True)
        return None


def read_filefield_bytes(file_field, *, use_cache: bool = True, cache_extra: str = '') -> bytes | None:
    """
    Read a FileField / FieldFile quickly.

    Order: process cache → storage.open → short Cloudinary fallback.
    """
    if not file_field:
        return None
    name = (getattr(file_field, 'name', None) or '').lstrip('/')
    if not name:
        return None

    if use_cache:
        cached = pdf_cache_get(name, cache_extra)
        if cached:
            return cached

    data = None
    try:
        file_field.open('rb')
        try:
            data = file_field.read()
        finally:
            try:
                file_field.close()
            except Exception:
                pass
    except Exception as e:
        logger.warning('Storage open failed for %s: %s', name, e)
        data = None

    if not data and hasattr(settings, 'CLOUDINARY_STORAGE') and settings.CLOUDINARY_STORAGE.get('CLOUD_NAME'):
        data = download_cloudinary_file(name)

    if data and use_cache:
        pdf_cache_set(name, data, cache_extra)
    return data or None


def read_legal_document_pdf_bytes(legal_doc, *, use_cache: bool = True) -> bytes | None:
    """Bytes for a LegalDocument.pdf_file, with cache keyed by name + status."""
    if not legal_doc or not getattr(legal_doc, 'pdf_file', None):
        return None
    status = getattr(legal_doc, 'status', '') or ''
    return read_filefield_bytes(
        legal_doc.pdf_file,
        use_cache=use_cache,
        cache_extra=status,
    )
