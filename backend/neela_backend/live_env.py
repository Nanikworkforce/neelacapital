"""Reads backend/.env, except in tests: those must never hold keys to live services."""
import os
import sys

from dotenv import load_dotenv

RUNNING_TESTS = (
    os.environ.get('DJANGO_TEST', '').strip().lower() in ('1', 'true', 'yes')
    or any(arg in ('test', 'pytest') for arg in sys.argv)
    or any(arg.endswith('pytest') for arg in sys.argv)
)


def load_live_env() -> None:
    if not RUNNING_TESTS:
        load_dotenv()
