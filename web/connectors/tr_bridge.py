"""Trade Republic bridge for miquin.

Talks JSON lines over stdin/stdout with the Node server and uses the open source
`pytr` library (https://github.com/pytr-org/pytr) for the private Trade Republic API.

Protocol
  stdin  #1: {"phone": "+34...", "pin": "1234", "data_dir": "...", "not_before": <unix ts>}
  stdin  #2 (only if asked): {"code": "123456"}
  stdout: {"event": "status"|"awaiting"|"logged_in"|"progress"|"result"|"error", ...}

The PIN is only used to start the login and is never written to disk; only the
session cookies are kept (in data_dir) so the next sync can skip the confirmation.
"""

import asyncio
import hashlib
import json
import logging
import pathlib
import sys
import tempfile
import traceback
from collections import Counter


def emit(**kw):
    sys.stdout.write(json.dumps(kw, default=str, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def read():
    line = sys.stdin.readline()
    return json.loads(line) if line.strip() else None


def main():
    # Keep pytr's logs on stderr so stdout stays a clean JSON channel.
    logging.basicConfig(stream=sys.stderr, level=logging.INFO)
    try:
        from pytr.api import TradeRepublicApi
        from pytr.event import Event
        from pytr.timeline import Timeline
        from pytr.transactions import TransactionExporter
    except ImportError as e:
        emit(event="error", message=f"No se pudo cargar pytr: {e}")
        return 1

    req = read()
    if not req:
        emit(event="error", message="Sin datos de acceso")
        return 1
    data_dir = pathlib.Path(req["data_dir"])
    data_dir.mkdir(parents=True, exist_ok=True)
    phone = req["phone"].replace(" ", "")
    key = hashlib.sha256(phone.encode()).hexdigest()[:12]

    tr = TradeRepublicApi(
        phone_no=phone,
        pin=req.get("pin") or "0000",
        save_cookies=True,
        cookies_file=data_dir / f"tr_session_{key}.txt",
        use_v2_login=True,
    )

    emit(event="status", message="Conectando con Trade Republic…")
    if tr.resume_websession():
        emit(event="logged_in", resumed=True)
    else:
        if not req.get("pin"):
            emit(event="error", message="La sesión guardada ha caducado. Introduce tu PIN para volver a conectar.")
            return 1
        countdown = tr.initiate_weblogin()
        if tr.weblogin_needs_authenticator:
            emit(event="awaiting", mode="authenticator", countdown=countdown)
            msg = read() or {}
            tr.complete_weblogin(msg.get("code"))
        else:
            emit(event="awaiting", mode="app", countdown=countdown)
            tr.complete_weblogin()
        emit(event="logged_in", resumed=False)

    emit(event="status", message="Descargando el historial de movimientos…")
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="miquin_tr_"))
    tl = Timeline(
        tr,
        tmp,
        not_before=float(req.get("not_before") or 0),
        store_event_database=False,
        scan_for_duplicates=False,
        dump_raw_data=False,
    )

    async def run():
        async def progress():
            while not tl.dl_done:
                emit(event="progress", transactions=len(tl.timeline_transactions), details=tl.received_detail, total=tl.all_detail)
                await asyncio.sleep(1.5)

        task = asyncio.create_task(progress())
        try:
            await tl.tl_loop()
        finally:
            task.cancel()

    asyncio.run(run())

    exporter = TransactionExporter(lang="en", date_with_time=False, decimal_localization=False)
    exporter._translate = lambda s: s  # keep raw keys and PP event types (BUY, SELL, DIVIDEND, ...)

    rows, unmapped, failed = [], Counter(), 0
    for raw in tl.events:
        try:
            ev = Event.from_dict(raw)
        except Exception:
            failed += 1
            continue
        produced = list(exporter.from_event(ev))
        if not produced:
            unmapped[raw.get("eventType") or "?"] += 1
        for i, r in enumerate(produced):
            row = {k.replace("CSVColumn_", "").lower(): v for k, v in r.items()}
            row["id"] = f"tr:{raw.get('id')}:{i}"
            row["title"] = raw.get("title")
            rows.append(row)

    emit(event="result", rows=rows, events=len(tl.events), unmapped=dict(unmapped), failed=failed)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # report any failure to the UI
        traceback.print_exc(file=sys.stderr)
        msg = str(e)
        if "TOO_MANY_REQUESTS" in msg or "429" in msg:
            msg = "Trade Republic ha limitado los intentos de inicio de sesión. Espera un rato y vuelve a probar."
        elif "401" in msg or "INVALID" in msg.upper():
            msg = f"Datos de acceso incorrectos o sesión rechazada ({msg})."
        emit(event="error", message=msg or type(e).__name__)
        sys.exit(1)
