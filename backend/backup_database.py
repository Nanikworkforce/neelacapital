"""
Save a copy of the live MySQL database to backend/backups/ on this computer.

    python backup_database.py

Needs only DATABASE_URL (from backend/.env or the environment); no MySQL tools to install.
The file holds tenants' personal details: keep it private and never commit it.

To restore, open phpMyAdmin in Hostinger's hPanel, pick an EMPTY database, choose Import and
select the .sql.gz file. Test a restore there now and then; never import over the live database.
"""
from __future__ import annotations

import gzip
import os
import sys
from datetime import datetime
from pathlib import Path
from urllib.parse import unquote, urlparse

BACKUP_DIR = Path(__file__).resolve().parent / 'backups'
ROWS_PER_INSERT = 200
END_MARKER = '-- Backup complete'


def connection_settings(url: str) -> dict:
    parts = urlparse(url)
    if not parts.scheme.startswith('mysql') or not parts.path.strip('/'):
        raise ValueError('DATABASE_URL must be a MySQL address (mysql://user:password@host/name).')
    return {
        'host': parts.hostname,
        'port': parts.port or 3306,
        'user': unquote(parts.username or ''),
        'password': unquote(parts.password or ''),
        'database': unquote(parts.path.lstrip('/')),
        'charset': 'utf8mb4',
    }


def quote_name(name: str) -> str:
    return '`' + name.replace('`', '``') + '`'


def quote_value(conn, value) -> str:
    if isinstance(value, (bytes, bytearray)):
        return f'0x{bytes(value).hex()}' if value else "''"
    return conn.escape(value)


def write_backup(conn, out, stream_cursor_class=None) -> dict[str, int]:
    """Write every table to `out` as SQL. Returns the number of rows saved per table."""
    counts: dict[str, int] = {}
    with conn.cursor() as cursor:
        # One moment in time for every table, without locking the live site.
        cursor.execute('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ')
        cursor.execute('START TRANSACTION WITH CONSISTENT SNAPSHOT')
        cursor.execute("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'")
        tables = [row[0] for row in cursor.fetchall()]

    out.write(f'-- Neela database backup {datetime.now().isoformat(timespec="seconds")}\n')
    out.write("SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS=0;\nSET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';\n")
    for table in tables:
        with conn.cursor() as cursor:
            cursor.execute(f'SHOW CREATE TABLE {quote_name(table)}')
            create = cursor.fetchone()[1]
        out.write(f'\n{create};\n')
        counts[table] = 0
        with conn.cursor(stream_cursor_class) as cursor:
            cursor.execute(f'SELECT * FROM {quote_name(table)}')
            columns = ', '.join(quote_name(col[0]) for col in cursor.description)
            while rows := cursor.fetchmany(ROWS_PER_INSERT):
                values = ',\n'.join(
                    '(' + ', '.join(quote_value(conn, v) for v in row) + ')' for row in rows
                )
                out.write(f'INSERT INTO {quote_name(table)} ({columns}) VALUES\n{values};\n')
                counts[table] += len(rows)
    out.write(f'\nSET FOREIGN_KEY_CHECKS=1;\n{END_MARKER}: {len(tables)} tables, {sum(counts.values())} rows\n')
    return counts


def main() -> int:
    import pymysql
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parent / '.env')
    url = (os.environ.get('DATABASE_URL') or '').strip()
    try:
        settings = connection_settings(url)
    except ValueError as e:
        print(f'ERROR: {e}')
        return 1

    BACKUP_DIR.mkdir(exist_ok=True)
    target = BACKUP_DIR / f'neela_backup_{datetime.now():%Y%m%d_%H%M%S}.sql.gz'
    partial = target.with_suffix('.partial')
    print('Saving the database...')
    try:
        conn = pymysql.connect(**settings, connect_timeout=30)
        try:
            with gzip.open(partial, 'wt', encoding='utf-8', newline='\n') as out:
                counts = write_backup(conn, out, pymysql.cursors.SSCursor)
        finally:
            conn.close()
        if not counts:
            raise RuntimeError('the database has no tables')
        partial.replace(target)
    except Exception as e:
        # An unfinished file must never be mistaken for a good backup.
        partial.unlink(missing_ok=True)
        print(f'ERROR: backup failed, nothing was saved: {e}')
        return 1

    print(f'Saved {len(counts)} tables and {sum(counts.values())} rows to {target}')
    print(f'Size: {target.stat().st_size / 1024:.0f} KB. Keep this file private: it holds tenant details.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
