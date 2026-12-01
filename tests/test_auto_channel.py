import copy
import socket
import sys
import tempfile
import unittest
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import MagicMock, call, patch

from poc import dt_backend


def ipv4(value):
    return SimpleNamespace(family=socket.AF_INET, address=value)


def ipv6(value):
    return SimpleNamespace(family=socket.AF_INET6, address=value)


# Function = Adapter Fixture
@contextmanager
def adapters(addresses=None, stats=None, local="192.0.2.10", index=12):
    if addresses is None:
        addresses = {"Wi-Fi": [ipv4(local), ipv6("fe80::1234%12")]}
    if stats is None:
        stats = {name: SimpleNamespace(isup=True) for name in addresses}
    probe = MagicMock()
    probe.getsockname.return_value = (local, 50000)
    ipv6_probe = MagicMock()
    with patch.object(dt_backend.socket, "socket") as factory, \
            patch.object(dt_backend.socket, "if_nametoindex", return_value=index) as lookup, \
            patch.object(dt_backend.psutil, "net_if_addrs", return_value=addresses), \
            patch.object(dt_backend.psutil, "net_if_stats", return_value=stats), \
            patch.object(dt_backend, "native_ipv6_disabled", return_value=False) as policy, \
            patch.object(dt_backend, "emit") as emit:
        def make_socket(family, kind):
            context = MagicMock()
            context.__enter__.return_value = probe if family == socket.AF_INET else ipv6_probe
            return context
        factory.side_effect = make_socket
        yield SimpleNamespace(factory=factory, probe=probe, ipv6_probe=ipv6_probe,
                              lookup=lookup, policy=policy, emit=emit)


class AutoChannelTests(unittest.TestCase):
    def options(self, **values):
        return {"clientHost": "192.0.2.42", "preferIpv6": "auto", "interface": "wlp4s0", **values}

    def test_route_selects_scoped_ipv6_and_does_not_change_input(self):
        options = self.options(skipLaunch=True, skipPower=True)
        original = copy.deepcopy(options)
        with adapters() as f:
            result = dt_backend.resolve_transfer_network(options)
        self.assertEqual(options, original)
        self.assertIsNot(result, options)
        self.assertTrue(result["preferIpv6"])
        self.assertEqual(result["interface"], "12")
        self.assertFalse(result["skipLaunch"])
        self.assertFalse(result["skipPower"])
        self.assertEqual(f.factory.call_args_list, [call(socket.AF_INET, socket.SOCK_DGRAM),
                                                   call(socket.AF_INET6, socket.SOCK_DGRAM)])
        f.probe.connect.assert_called_once_with(("192.0.2.42", 1004))
        f.ipv6_probe.bind.assert_called_once_with(("fe80::1234", 0, 0, 12))
        f.ipv6_probe.connect.assert_not_called()
        f.lookup.assert_not_called()
        self.assertIn("Wi-Fi", str(f.emit.call_args_list))

    def test_unscoped_ipv6_uses_the_routed_interface_index(self):
        with adapters({"Ethernet": [ipv4("192.0.2.10"), ipv6("fe80::1234")]}, index=7) as f:
            result = dt_backend.resolve_transfer_network(self.options(interface="stale-interface"))
        self.assertEqual(result["interface"], "7")
        self.assertTrue(result["preferIpv6"])
        f.lookup.assert_called_once_with("Ethernet")

    def test_named_ipv6_scope_uses_the_actual_adapter_name(self):
        with adapters({"Ethernet": [ipv4("192.0.2.10"), ipv6("fe80::1234%Ethernet")]}, index=9) as f:
            result = dt_backend.resolve_transfer_network(self.options())
        self.assertEqual(result["interface"], "9")
        self.assertTrue(result["preferIpv6"])
        f.lookup.assert_called_once_with("Ethernet")

    def test_other_adapters_ipv6_does_not_enable_the_ps5_channel(self):
        addresses = {
            "Unused Ethernet": [ipv4("198.51.100.2"), ipv6("fe80::9876%9")],
            "Wi-Fi": [ipv4("192.0.2.10")],
        }
        with adapters(addresses) as f:
            result = dt_backend.resolve_transfer_network(self.options(skipLaunch=True, skipPower=True))
        self.assertFalse(result["preferIpv6"])
        self.assertTrue(result["skipLaunch"])
        self.assertTrue(result["skipPower"])
        self.assertIn("IPv6 is unavailable on Wi-Fi; using IPv4", str(f.emit.call_args_list))

    def test_global_and_loopback_ipv6_do_not_count_as_link_local_support(self):
        addresses = {"Wi-Fi": [ipv4("192.0.2.10"), ipv6("2001:db8::1"), ipv6("::1")]}
        with adapters(addresses):
            result = dt_backend.resolve_transfer_network(self.options())
        self.assertFalse(result["preferIpv6"])

    def test_a_down_adapter_uses_ipv4(self):
        with adapters(stats={"Wi-Fi": SimpleNamespace(isup=False)}) as f:
            result = dt_backend.resolve_transfer_network(self.options())
        self.assertFalse(result["preferIpv6"])
        self.assertIn("not active", str(f.emit.call_args_list))

    def test_missing_route_adapter_uses_ipv4(self):
        with adapters({"Other": [ipv4("198.51.100.2"), ipv6("fe80::1%8")]}) as f:
            result = dt_backend.resolve_transfer_network(self.options())
        self.assertFalse(result["preferIpv6"])
        self.assertIn("could not be identified", str(f.emit.call_args_list))

    def test_a_windows_system_disable_overrides_an_existing_ipv6_address(self):
        with adapters() as f:
            f.policy.return_value = True
            result = dt_backend.resolve_transfer_network(self.options())
        self.assertFalse(result["preferIpv6"])
        f.factory.assert_not_called()
        self.assertIn("disabled in Windows", str(f.emit.call_args_list))

    def test_lookup_failures_use_ipv4_and_explain_the_reason(self):
        with adapters() as f:
            f.probe.connect.side_effect = OSError("no route")
            result = dt_backend.resolve_transfer_network(self.options())
        self.assertFalse(result["preferIpv6"])
        self.assertIn("adapter detection failed", str(f.emit.call_args_list))
        self.assertIn("no route", str(f.emit.call_args_list))

    def test_adapter_lookup_errors_use_ipv4(self):
        with adapters(), patch.object(dt_backend.psutil, "net_if_addrs", side_effect=dt_backend.psutil.AccessDenied()):
            result = dt_backend.resolve_transfer_network(self.options())
        self.assertFalse(result["preferIpv6"])

    def test_an_unresolvable_scope_uses_ipv4(self):
        addresses = {"Wi-Fi": [ipv4("192.0.2.10"), ipv6("fe80::1234")]}
        with adapters(addresses) as f:
            f.lookup.side_effect = OSError("missing interface")
            result = dt_backend.resolve_transfer_network(self.options())
        self.assertFalse(result["preferIpv6"])

    def test_invalid_scope_indexes_are_not_used(self):
        for scope in ("0", str(0x100000000)):
            with self.subTest(scope=scope), adapters({"Wi-Fi": [ipv4("192.0.2.10"), ipv6("fe80::1%" + scope)]}):
                result = dt_backend.resolve_transfer_network(self.options())
            self.assertFalse(result["preferIpv6"])

    def test_an_unbindable_ipv6_address_uses_ipv4(self):
        with adapters() as f:
            f.ipv6_probe.bind.side_effect = OSError("address is not ready")
            result = dt_backend.resolve_transfer_network(self.options())
        self.assertFalse(result["preferIpv6"])
        self.assertIn("IPv6 is unavailable", str(f.emit.call_args_list))
        f.ipv6_probe.sendto.assert_not_called()

    def test_a_later_bindable_link_local_address_can_be_used(self):
        addresses = {"Wi-Fi": [ipv4("192.0.2.10"), ipv6("fe80::1111%12"), ipv6("fe80::2222%14")]}
        with adapters(addresses) as f:
            f.ipv6_probe.bind.side_effect = [OSError("stale address"), None]
            result = dt_backend.resolve_transfer_network(self.options())
        self.assertTrue(result["preferIpv6"])
        self.assertEqual(result["interface"], "14")
        self.assertEqual(f.ipv6_probe.bind.call_args_list,
                         [call(("fe80::1111", 0, 0, 12)), call(("fe80::2222", 0, 0, 14))])

    def test_explicit_ipv6_clients_keep_the_existing_ipv6_path(self):
        with adapters() as f:
            result = dt_backend.resolve_transfer_network(self.options(clientHost="fe80::1%14"))
        self.assertTrue(result["preferIpv6"])
        self.assertEqual(result["clientHost"], "fe80::1%14")
        f.factory.assert_not_called()

    def test_legacy_boolean_and_omitted_preferences_do_not_probe_the_adapter(self):
        with adapters() as f:
            for mode in (True, False, None):
                options = self.options(preferIpv6=mode)
                if mode is None:
                    options.pop("preferIpv6")
                self.assertEqual(dt_backend.resolve_transfer_network(options), options)
        f.factory.assert_not_called()
        f.policy.assert_not_called()

    def test_download_resolves_auto_before_launching_the_console(self):
        with tempfile.TemporaryDirectory() as output, adapters(), \
                patch.object(dt_backend, "launch_console", side_effect=RuntimeError("stop before transfer")) as launch:
            with self.assertRaisesRegex(RuntimeError, "stop before transfer"):
                dt_backend.download(self.options(output=output, oracleHost="192.0.2.20", skipLaunch=True))
        launch.assert_called_once_with("192.0.2.42", skip_launch=False)


class NativeIpv6PolicyTests(unittest.TestCase):
    def registry(self, value=0):
        registry = MagicMock()
        registry.QueryValueEx.return_value = (value, 4)
        return registry

    def test_windows_reads_only_the_native_disable_bit(self):
        for value, disabled in ((0, False), (0x20, False), (0x10, True), (0xff, True), (-1, True)):
            registry = self.registry(value)
            with self.subTest(value=value), patch.object(sys, "platform", "win32"), patch.dict(sys.modules, {"winreg": registry}):
                self.assertEqual(dt_backend.native_ipv6_disabled(), disabled)
            registry.OpenKey.assert_called_once_with(registry.HKEY_LOCAL_MACHINE,
                                                     r"SYSTEM\CurrentControlSet\Services\Tcpip6\Parameters",
                                                     0, registry.KEY_QUERY_VALUE)
            registry.SetValueEx.assert_not_called()
            registry.CreateKey.assert_not_called()

    def test_missing_windows_policy_uses_the_windows_default(self):
        registry = self.registry()
        registry.QueryValueEx.side_effect = FileNotFoundError()
        with patch.object(sys, "platform", "win32"), patch.dict(sys.modules, {"winreg": registry}):
            self.assertFalse(dt_backend.native_ipv6_disabled())

    def test_unreadable_windows_policy_uses_ipv4(self):
        read_policy = dt_backend.native_ipv6_disabled
        registry = self.registry()
        registry.OpenKey.side_effect = PermissionError("policy denied")
        with adapters() as f, patch.object(sys, "platform", "win32"), \
                patch.dict(sys.modules, {"winreg": registry}):
            f.policy.side_effect = read_policy
            result = dt_backend.resolve_transfer_network({"clientHost": "192.0.2.42", "preferIpv6": "auto"})
        self.assertFalse(result["preferIpv6"])
        self.assertIn("policy denied", str(f.emit.call_args_list))
        f.factory.assert_not_called()

    def test_invalid_windows_policy_is_not_treated_as_ipv6_ready(self):
        registry = self.registry("unreadable")
        with patch.object(sys, "platform", "win32"), patch.dict(sys.modules, {"winreg": registry}):
            with self.assertRaisesRegex(ValueError, "unreadable"):
                dt_backend.native_ipv6_disabled()

    def test_non_windows_networks_do_not_read_the_registry(self):
        registry = self.registry()
        with patch.object(sys, "platform", "linux"), patch.dict(sys.modules, {"winreg": registry}):
            self.assertFalse(dt_backend.native_ipv6_disabled())
        registry.OpenKey.assert_not_called()


if __name__ == "__main__":
    unittest.main()
