#!/bin/bash

# Run database migrations
echo "Running database migrations..."
python manage.py migrate

# Keep balances consistent: Pending proof-of-payment does not count until Paid
echo "Recalculating tenant balances..."
python manage.py recalculate_balances

# Ensure residential lease application templates exist in Legal
echo "Seeding residential lease packet templates..."
python manage.py seed_wills_packet

# Collect static files
echo "Collecting static files..."
python manage.py collectstatic --noinput

# Create superuser if env vars are set
echo "Checking for superuser creation..."
python manage.py create_superuser_from_env

# Point Edilberto lease #54 at the recoverable tenant-signed PDF (idempotent)
echo "Repairing Edilberto lease PDF pointer if needed..."
python manage.py repair_edilberto_lease_pdf || true

# Start Celery worker in the background
echo "Starting Celery worker..."
celery -A neela_backend worker --loglevel=info --concurrency=2 &

# Start Gunicorn
echo "Starting Gunicorn..."
gunicorn neela_backend.wsgi:application --bind 0.0.0.0:$PORT
