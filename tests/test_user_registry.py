import io
import json
import os
import sqlite3
import struct
import tempfile
import unittest
from contextlib import closing, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, call, patch

from poc import dt_backend, dt_download, dt_source


class RegistryDownloadTests(unittest.TestCase):
    def test_read_user_registry(self):
        user_id = 0x13BA623E
        descriptor = struct.pack("<IIII", dt_download.USER_REGISTRY_RECORD, user_id, 0x8C0, 1) + struct.pack("<Q", 3)
        channel = SimpleNamespace(
            request=Mock(return_value=30),
            response=Mock(return_value=(0, b"")),
            sock=Mock(),
            recv_key=b"key",
            recv_nonce=b"nonce",
            recv_sequence=4,
            recv_body=Mock(return_value=b"JP\0"),
        )
        with patch.object(dt_download, "recv_record", return_value=descriptor):
            value = dt_download.read_user_registry(channel, user_id, 0x8C0, 1, 3)
        self.assertEqual(value, b"JP\0")
        channel.request.assert_called_once_with(0xB5, struct.pack("<IIIIQ", user_id, 0x8C0, 1, 0, 3))
        channel.response.assert_called_once_with(0xB5, 30)
        channel.recv_body.assert_called_once_with(3)
        self.assertEqual(channel.recv_sequence, 5)

    def test_read_user_registry_declined(self):
        channel = SimpleNamespace(request=Mock(return_value=30), response=Mock(return_value=(2, b"")))
        self.assertIsNone(dt_download.read_user_registry(channel, 1, 0x8C0, 1, 3))

    def test_save_user_registry(self):
        user_id = 0x13BA623E
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            metadata = root / "Transfer-Metadata" / "metadata.db"
            metadata.parent.mkdir()
            with closing(sqlite3.connect(metadata)) as db:
                db.execute("CREATE TABLE user_info_tbl (user_id INTEGER)")
                db.execute("INSERT INTO user_info_tbl VALUES (?)", (user_id,))
                db.commit()
            channel = SimpleNamespace(sock=Mock())
            with patch.object(dt_backend, "read_user_registry", return_value=b"JP\0") as read:
                dt_backend.save_user_registry(channel, root)
            read.assert_called_once_with(channel, user_id, 0x8C0, 1, 3)
            values = json.loads((root / "Transfer-Metadata" / "user-registry.json").read_text())
            self.assertEqual(values, {f"{user_id:08x}": {"0x8c0": b"JP\0".hex()}})
            self.assertEqual(channel.sock.settimeout.call_args_list, [call(15), call(310)])

    def test_registry_text_rejects_binary_and_empty_values(self):
        self.assertTrue(dt_backend.registry_text(b"JP\0"))
        self.assertFalse(dt_backend.registry_text(b"\0\0\0"))
        self.assertFalse(dt_backend.registry_text(b"\xff\0"))


class RegistrySourceTests(unittest.TestCase):
    def test_replays_downloaded_japan_registry_value(self):
        user_id = 0x13BA623E
        body = struct.pack("<IIIIQ", user_id, 0x8C0, 1, 0, 3)
        with tempfile.TemporaryDirectory() as directory:
            registry = Path(directory) / "user-registry.json"
            registry.write_text(json.dumps({f"{user_id:08x}": {"0x8c0": b"JP\0".hex()}}))
            with patch.dict(os.environ, {"DT_USER_REGISTRY": str(registry)}):
                self.assertEqual(dt_source.user_registry_value(body, 30), b"JP\0")

    def test_login_name_still_comes_from_transfer_metadata(self):
        user_id = 0x13BA623E
        with tempfile.TemporaryDirectory() as directory:
            metadata = Path(directory) / "metadata.db"
            with closing(sqlite3.connect(metadata)) as db:
                db.execute("CREATE TABLE user_info_tbl (user_id INTEGER, login_id TEXT)")
                db.execute("INSERT INTO user_info_tbl VALUES (?, ?)", (user_id, "player"))
                db.commit()
            with patch.object(dt_source, "METADATA_PATH", str(metadata)):
                body = struct.pack("<IIIIQ", user_id, 0x101, 1, 0, 16)
                self.assertEqual(dt_source.user_registry_value(body, 30), b"player\0".ljust(16, b"\0"))

    def test_missing_registry_value_has_structured_diagnostic(self):
        body = struct.pack("<IIIIQ", 0x13BA623E, 0x8C0, 1, 0, 3)
        output = io.StringIO()
        with patch.object(dt_source, "downloaded_registry_value", return_value=b""), redirect_stdout(output):
            self.assertEqual(dt_source.user_registry_value(body, 30), b"\0\0\0")
        compat = next(line for line in output.getvalue().splitlines() if line.startswith("[compat]"))
        self.assertEqual(compat, "[compat] no registry value cmd=0xb5 sub=30 key=0x8c0 type=1 size=3")
        self.assertNotIn("13ba623e", compat.lower())

    def test_unsupported_command_diagnostics(self):
        output = io.StringIO()
        with redirect_stdout(output):
            dt_source.log_unsupported_command(0xB5, 30, 0x140, 24, "control", 2)
            dt_source.log_unsupported_command(0xFF, 4, 0x140, 8, "data")
        self.assertEqual(
            output.getvalue().splitlines(),
            [
                "[compat] unsupported control command cmd=0xb5 sub=30 version=0x140 size=24 result=2",
                "[compat] unsupported data command cmd=0xff sub=4 version=0x140 size=8",
            ],
        )


class RegistryProtocolTests(unittest.TestCase):
    def test_b5_exchange_returns_cached_japan_value(self):
        import socket
        import threading
        from poc.dt_psk_client import recv_exact, recv_record, send_record

        client, server = socket.socketpair()
        key, nonce = bytes(16), bytes(8)
        errors = []

        def serve():
            try:
                dt_source.serve_data(server, "unused", 0)
            except Exception as exc:
                errors.append(exc)

        with patch.object(dt_source, "derive_session", return_value=(key, key, nonce, nonce)), \
             patch.object(dt_source, "downloaded_registry_value", return_value=b"JP\0"):
            thread = threading.Thread(target=serve)
            thread.start()
            user_id = 0x13BA623E
            body = struct.pack("<IIIIQ", user_id, 0x8C0, 1, 0, 3)
            client.sendall(bytes(64))
            recv_exact(client, 64)
            send_record(client, key, nonce, 0, b"")
            send_record(client, key, nonce, 1, struct.pack("<BBHIQ", 0xB5, 30, 0x140, 0, len(body)))
            send_record(client, key, nonce, 2, body)
            response = recv_record(client, key, nonce, 0)
            descriptor = recv_record(client, key, nonce, 1)
            value = recv_record(client, key, nonce, 2)
            client.close()
            thread.join(3)
        server.close()
        self.assertFalse(thread.is_alive())
        self.assertEqual(errors, [])
        self.assertEqual(struct.unpack("<BBHIQ", response), (0xB5, 30, 0x140, 0, 0))
        self.assertEqual(descriptor[:16], struct.pack("<IIII", 0x35525547, user_id, 0x8C0, 1))
        self.assertEqual(struct.unpack_from("<Q", descriptor, 16)[0], 3)
        self.assertEqual(value, b"JP\0")


if __name__ == "__main__":
    unittest.main()
