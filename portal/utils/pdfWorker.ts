import * as pdfjsLib from 'pdfjs-dist';

/**
 * Hostinger serves hashed `.mjs` assets as text/plain, which breaks pdf.js workers.
 * Serve a stable `.js` copy from /portal/public instead.
 */
const workerSrc = `${import.meta.env.BASE_URL}pdf.worker.min.js`;

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

export { pdfjsLib };
