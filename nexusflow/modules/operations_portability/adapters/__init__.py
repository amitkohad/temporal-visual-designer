"""Synthetic provider conformance bindings (F10-T03 / F10-A04).

Binds fake placement, admission, lifecycle, and diagnostics adapters to the
domain Protocols. No Azure SDK, infrastructure manifests, or cloud exporters.
"""

from nexusflow.modules.operations_portability.adapters.conformance import (
    FakeProviderBindings,
    assert_no_cloud_sdk_imports,
    bind_fake_providers,
)

__all__ = [
    "FakeProviderBindings",
    "assert_no_cloud_sdk_imports",
    "bind_fake_providers",
]
