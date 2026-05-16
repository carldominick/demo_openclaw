---
summary: "CLI reference for `openclaw policy` conformance checks"
read_when:
  - You want to check OpenClaw settings against an authored policy.jsonc
  - You want policy findings in doctor lint
  - You need policy, evidence, and findings hashes for audit evidence
title: "Policy"
---

# `openclaw policy`

`openclaw policy` is provided by the bundled `policy` extension. Policy is an
enterprise conformance feature: it lets an operator express required workspace
posture in `policy.jsonc`, checks existing OpenClaw surfaces against those
requirements, and emits audit evidence that can be recorded.

Policy is a conformance layer over existing OpenClaw settings. It does not add
a second configuration system. `policy.jsonc` defines authored requirements,
OpenClaw observes current settings and workspace declarations as evidence, and
policy registers health checks that report drift. The final conformance signal
is a clean `doctor --lint` run; policy contributes findings to that shared lint
surface instead of creating a separate health gate.

Policy currently manages configured channels, MCP servers, model providers,
network SSRF posture, Gateway exposure posture, redacted secrets/auth
provenance, and governed tool declarations. For example, IT or a workspace
operator can record that Telegram is not an approved channel provider, restrict
MCP servers and model refs to approved entries, require private-network
fetch/browser access to remain disabled, require Gateway bind/auth/HTTP
exposure to stay within reviewed bounds, require secrets to use managed
references, require auth profiles to carry provider/mode metadata, require
governed tools to carry risk and sensitivity metadata, then use `doctor --lint`
as the shared conformance gate.

Use policy when a workspace needs a durable statement such as "these channels
must not be enabled" or "governed tools must declare approval metadata" and a
repeatable way to prove that OpenClaw still conforms to that statement. Use
regular config and workspace docs alone when you only need local behavior and
do not need policy findings or attestation output.

## Enable

Enable the bundled policy extension before first use:

```bash
openclaw plugins enable policy
```

When policy is enabled, the extension registers policy health checks with the
shared health registry. Doctor then runs registered checks; doctor does not
load plugins itself. The extension remains enabled even if `policy.jsonc` is
missing, so doctor can report that the policy artifact needs to be restored or
added.

## Author Policy

Policy is authored, not generated from the user's current settings. A minimal
policy for channels, MCP servers, model providers, network posture, Gateway
exposure, secrets/auth provenance, and tool metadata looks like this:

```jsonc
{
  "channels": {
    "denyRules": [
      {
        "id": "no-telegram",
        "when": { "provider": "telegram" },
        "reason": "Telegram is not approved for this workspace.",
      },
    ],
  },
  "mcp": {
    "servers": {
      "allow": ["docs"],
      "deny": ["untrusted"],
    },
  },
  "models": {
    "providers": {
      "allow": ["openai", "anthropic"],
      "deny": ["openrouter"],
    },
  },
  "network": {
    "privateNetwork": {
      "allow": false,
    },
  },
  "gateway": {
    "exposure": {
      "allowNonLoopbackBind": false,
      "allowTailscaleFunnel": false,
    },
    "auth": {
      "requireAuth": true,
      "requireExplicitRateLimit": true,
    },
    "controlUi": {
      "allowInsecure": false,
    },
    "remote": {
      "allow": false,
    },
    "http": {
      "denyEndpoints": ["chatCompletions", "responses"],
      "requireUrlAllowlists": true,
    },
  },
  "secrets": {
    "disallowInline": true,
    "requireManagedProviders": true,
    "denySources": ["exec"],
    "allowInsecureProviders": false,
  },
  "auth": {
    "profiles": {
      "requireMetadata": ["provider", "mode"],
      "allowModes": ["api_key", "token"],
    },
  },
  "tools": {
    "requireMetadata": ["risk", "sensitivity", "owner"],
  },
}
```

The rules are the authority. A category block is only a namespace; checks run
when a concrete rule is present. OpenClaw reads current `channels.*` settings
`mcp.servers.*`, `models.providers.*`, selected agent model refs, network SSRF
settings, Gateway bind/auth/Control UI/Tailscale/remote/HTTP posture, secret
provider/input provenance, auth profile metadata, and `TOOLS.md` declarations
as evidence, then reports observed state that does not conform. Secret evidence
is redacted: policy records inline-vs-SecretRef posture and provider/source
provenance, never raw secret values.

## Commands

```bash
openclaw policy check
openclaw policy check --json
openclaw policy check --severity-min error
openclaw policy watch --once
openclaw policy diff before.json after.json
```

`policy check` runs only the policy check set and emits the observed workspace
evidence plus policy, evidence, findings, and attestation hashes. The same
findings also appear in `openclaw doctor --lint` when the policy extension is
enabled, and `doctor --lint` is the workspace-level gate.

Example JSON output:

```json
{
  "ok": true,
  "attestation": {
    "checkedAt": "2026-05-10T20:00:00.000Z",
    "policy": {
      "path": "policy.jsonc",
      "hash": "sha256:..."
    },
    "workspace": {
      "scope": "policy",
      "hash": "sha256:..."
    },
    "findingsHash": "sha256:...",
    "attestationHash": "sha256:..."
  },
  "evidence": {
    "channels": [
      {
        "id": "telegram",
        "provider": "telegram",
        "source": "oc://openclaw.config/channels/telegram",
        "enabled": false
      }
    ],
    "mcpServers": [
      {
        "id": "docs",
        "transport": "stdio",
        "source": "oc://openclaw.config/mcp/servers/docs",
        "command": "npx"
      }
    ],
    "modelProviders": [
      {
        "id": "openai",
        "source": "oc://openclaw.config/models/providers/openai"
      }
    ],
    "modelRefs": [
      {
        "ref": "openai/gpt-5.5",
        "provider": "openai",
        "model": "gpt-5.5",
        "source": "oc://openclaw.config/agents/defaults/model"
      }
    ],
    "network": [
      {
        "id": "browser-private-network",
        "source": "oc://openclaw.config/browser/ssrfPolicy/dangerouslyAllowPrivateNetwork",
        "value": false
      }
    ],
    "gatewayExposure": [
      {
        "id": "gateway-bind",
        "kind": "bind",
        "source": "oc://openclaw.config/gateway/bind",
        "value": "loopback",
        "nonLoopback": false
      },
      {
        "id": "gateway-auth-mode",
        "kind": "auth",
        "source": "oc://openclaw.config/gateway/auth/mode",
        "value": "token",
        "explicit": true
      }
    ],
    "secrets": [
      {
        "id": "vault",
        "kind": "provider",
        "source": "oc://openclaw.config/secrets/providers/vault",
        "providerSource": "file"
      },
      {
        "id": "oc://openclaw.config/models/providers/openai/apiKey",
        "kind": "input",
        "source": "oc://openclaw.config/models/providers/openai/apiKey",
        "provenance": "secretRef",
        "refSource": "env",
        "refProvider": "vault"
      }
    ],
    "authProfiles": [
      {
        "id": "github",
        "source": "oc://openclaw.config/auth/profiles/github",
        "validMetadata": true,
        "provider": "github",
        "mode": "token"
      }
    ],
    "tools": [
      {
        "id": "deploy",
        "source": "oc://TOOLS.md/tools/deploy",
        "line": 12,
        "risk": "critical",
        "sensitivity": "restricted",
        "capabilities": ["IRREVERSIBLE_EXTERNAL"]
      }
    ]
  },
  "checksRun": 30,
  "checksSkipped": 0,
  "findings": []
}
```

The policy hash identifies the authored rule artifact. The evidence block
records the observed OpenClaw state used by the policy checks. The
`workspace.hash` value identifies that evidence payload for the checked scope.
The findings hash identifies the exact finding set returned by the check.
`checkedAt` records when the evaluation ran. The attestation hash identifies
the stable claim: policy hash, evidence hash, findings hash, and whether the
result was clean. It intentionally does not include `checkedAt`, so the same
policy state produces the same attestation across repeated checks. Together,
these form the audit tuple for this policy check.

If a later gateway or supervisor uses policy to block, approve, or annotate a
runtime action, it should record the attestation hash from the last clean policy
check. That single value binds the policy file, observed evidence, findings,
and clean result used to justify the decision. The `checkedAt` field remains in
the JSON output for audit logs, but it is not part of the stable attestation
hash.

`policy watch` repeats the same evaluation and compares the current
attestation with `expectedAttestationHash`. Use it when a supervisor or gateway
has accepted a clean policy check and the workspace needs a local signal when
policy evidence changes. A stale watch result means the workspace should run
`policy check`, review the new attestation, and update the out-of-band accepted
attestation before relying on the previous approval.

`policy diff` compares two saved `policy check --json` outputs to explain what
changed: the authored policy, observed evidence, finding set, or clean/dirty
result. It ignores `checkedAt` for drift decisions because that timestamp is
audit metadata, not part of the accepted stable attestation.

The tool runtime gate also includes structured approval metadata on gateway
approval requests: policy path/hash, configured expected hash when present, the
accepted attestation hash when present, the current policy evidence hash, and
the target tool reference. Gateway approval request, list, and resolve events
preserve that metadata so supervisors can audit the decision against the policy
and workspace state that produced it. If the current attestation no longer
matches `expectedAttestationHash`, the runtime gate fails closed before asking
for approval and reports both the current and expected attestation hashes.

Policy findings can include both `target` and `requirement`. `target` is the
observed thing that does not conform. `requirement` is the authored policy rule
that made it a finding. Config and workspace findings can use `oc://` when
they point to resolvable documents. Runtime findings should stay focused on the
runtime evidence payload; any `target` value is only a compact evidence label,
not a new path language.

## Configuration

Policy config lives under `plugins.entries.policy.config`:

```jsonc
{
  "plugins": {
    "entries": {
      "policy": {
        "enabled": true,
        "config": {
          "enabled": true,
          "runtimeToolPolicy": false,
          "workspaceRepairs": false,
          "expectedHash": "sha256:...",
          "expectedAttestationHash": "sha256:...",
          "path": "policy.jsonc",
        },
      },
    },
  },
}
```

| Setting                   | Purpose                                                                  |
| ------------------------- | ------------------------------------------------------------------------ |
| `enabled`                 | Enable policy checks even before `policy.jsonc` exists.                  |
| `runtimeToolPolicy`       | Apply authored tool metadata requirements through the trusted tool hook. |
| `workspaceRepairs`        | Allow `doctor --fix` to edit policy-managed workspace settings.          |
| `expectedHash`            | Optional hash-lock for the approved policy artifact.                     |
| `expectedAttestationHash` | Optional hash-lock for the last accepted clean policy check.             |
| `path`                    | Workspace-relative location of the policy artifact.                      |

Tool metadata requirements are authored in `policy.jsonc` with `tools.requireMetadata`, for example `["risk", "sensitivity", "owner"]`.

Set `plugins.entries.policy.config.enabled` to `false` to disable policy
checks for a workspace.

## Checks

Policy currently verifies:

| Check id                                     | Finding                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------- |
| `policy/policy-jsonc-missing`                | Policy is enabled but `policy.jsonc` is missing.                          |
| `policy/policy-jsonc-invalid`                | Policy cannot be parsed or contains malformed rule entries.               |
| `policy/policy-hash-mismatch`                | Policy does not match configured `expectedHash`.                          |
| `policy/attestation-hash-mismatch`           | Current policy evidence no longer matches the accepted attestation.       |
| `policy/channels-denied-provider`            | An enabled channel matches a channel deny rule.                           |
| `policy/channels-denied-provider-running`    | A denied channel account is still running in supplied runtime evidence.   |
| `policy/mcp-denied-server`                   | A configured MCP server is denied by policy.                              |
| `policy/mcp-unapproved-server`               | A configured MCP server is outside the allowlist.                         |
| `policy/models-denied-provider`              | A configured model provider or model ref uses a denied provider.          |
| `policy/models-unapproved-provider`          | A configured model provider or model ref is outside the allowlist.        |
| `policy/network-private-access-enabled`      | A private-network SSRF escape hatch is enabled when policy denies it.     |
| `policy/gateway-non-loopback-bind`           | Gateway bind posture permits non-loopback exposure when policy denies it. |
| `policy/gateway-auth-disabled`               | Gateway authentication is disabled when policy requires auth.             |
| `policy/gateway-rate-limit-missing`          | Gateway auth rate-limit posture is not explicit when policy requires it.  |
| `policy/gateway-control-ui-insecure`         | Gateway Control UI insecure exposure toggles are enabled.                 |
| `policy/gateway-tailscale-funnel`            | Gateway Tailscale Funnel exposure is enabled when policy denies it.       |
| `policy/gateway-remote-enabled`              | Gateway remote mode/config is enabled when policy denies it.              |
| `policy/gateway-http-endpoint-enabled`       | A Gateway HTTP API endpoint is enabled while denied by policy.            |
| `policy/gateway-http-url-fetch-unrestricted` | Gateway HTTP URL-fetch input lacks a required URL allowlist.              |
| `policy/secrets-inline-value`                | A secret input uses an inline value when policy requires a SecretRef.     |
| `policy/secrets-unmanaged-provider`          | A SecretRef references a provider not declared under `secrets.providers`. |
| `policy/secrets-denied-provider-source`      | A secret provider or reference uses a source denied by policy.            |
| `policy/secrets-insecure-provider`           | A secret provider opts into insecure posture when policy denies it.       |
| `policy/auth-profile-invalid-metadata`       | An auth profile is missing valid provider or mode metadata.               |
| `policy/auth-profile-unapproved-mode`        | An auth profile mode is outside the policy allowlist.                     |
| `policy/tools-missing-risk-level`            | A governed tool declaration is missing risk metadata.                     |
| `policy/tools-unknown-risk-level`            | A governed tool declaration uses an unknown risk value.                   |
| `policy/tools-missing-sensitivity-token`     | A governed tool declaration is missing sensitivity metadata.              |
| `policy/tools-missing-owner`                 | A governed tool declaration is missing owner metadata.                    |
| `policy/tools-unknown-sensitivity-token`     | A governed tool declaration uses an unknown sensitivity value.            |

Example JSON finding:

```json
{
  "checkId": "policy/channels-denied-provider",
  "severity": "error",
  "message": "Channel 'telegram' uses denied provider 'telegram'.",
  "source": "policy",
  "path": "openclaw config",
  "ocPath": "oc://openclaw.config/channels/telegram",
  "target": "oc://openclaw.config/channels/telegram",
  "requirement": "oc://policy.jsonc/channels/denyRules/#0",
  "fixHint": "Telegram is not approved for this workspace."
}
```

Example tool finding:

```json
{
  "checkId": "policy/tools-missing-risk-level",
  "severity": "error",
  "message": "TOOLS.md tool 'deploy' has no explicit risk classification.",
  "source": "policy",
  "path": "TOOLS.md",
  "line": 12,
  "ocPath": "oc://TOOLS.md/tools/deploy",
  "target": "oc://TOOLS.md/tools/deploy",
  "requirement": "oc://policy.jsonc/tools/requireMetadata"
}
```

Example MCP finding:

```json
{
  "checkId": "policy/mcp-unapproved-server",
  "severity": "error",
  "message": "MCP server 'remote' is not in the policy allowlist.",
  "source": "policy",
  "path": "openclaw config",
  "ocPath": "oc://openclaw.config/mcp/servers/remote",
  "target": "oc://openclaw.config/mcp/servers/remote",
  "requirement": "oc://policy.jsonc/mcp/servers/allow"
}
```

Example model-provider finding:

```json
{
  "checkId": "policy/models-unapproved-provider",
  "severity": "error",
  "message": "Model ref 'anthropic/claude-sonnet-4.7' uses unapproved provider 'anthropic'.",
  "source": "policy",
  "path": "openclaw config",
  "ocPath": "oc://openclaw.config/agents/defaults/model/fallbacks/#0",
  "target": "oc://openclaw.config/agents/defaults/model/fallbacks/#0",
  "requirement": "oc://policy.jsonc/models/providers/allow"
}
```

Example network finding:

```json
{
  "checkId": "policy/network-private-access-enabled",
  "severity": "error",
  "message": "Network setting 'browser-private-network' allows private-network access.",
  "source": "policy",
  "path": "openclaw config",
  "ocPath": "oc://openclaw.config/browser/ssrfPolicy/dangerouslyAllowPrivateNetwork",
  "target": "oc://openclaw.config/browser/ssrfPolicy/dangerouslyAllowPrivateNetwork",
  "requirement": "oc://policy.jsonc/network/privateNetwork/allow"
}
```

Example Gateway exposure finding:

```json
{
  "checkId": "policy/gateway-non-loopback-bind",
  "severity": "error",
  "message": "Gateway bind setting 'gateway-bind' permits non-loopback exposure.",
  "source": "policy",
  "path": "openclaw config",
  "ocPath": "oc://openclaw.config/gateway/bind",
  "target": "oc://openclaw.config/gateway/bind",
  "requirement": "oc://policy.jsonc/gateway/exposure/allowNonLoopbackBind"
}
```

Example redacted secret finding:

```json
{
  "checkId": "policy/secrets-inline-value",
  "severity": "error",
  "message": "A configured secret input uses an inline value where policy requires a SecretRef.",
  "source": "policy",
  "path": "openclaw config",
  "ocPath": "oc://openclaw.config/models/providers/openai/apiKey",
  "target": "oc://openclaw.config/models/providers/openai/apiKey",
  "requirement": "oc://policy.jsonc/secrets/disallowInline"
}
```

## Repair

`doctor --lint` and `policy check` are read-only.

`doctor --fix` only edits policy-managed workspace settings when
`workspaceRepairs` is explicitly enabled. Without that opt-in, policy checks
report what they would repair and leave settings unchanged.

In this version, repair can disable channels that are enabled in OpenClaw config
but denied by `channels.denyRules`.

## Runtime Tool Policy

OpenClaw config can also opt into a small runtime tool gate:

```jsonc
{
  "plugins": {
    "entries": {
      "policy": {
        "enabled": true,
        "config": {
          "enabled": true,
          "runtimeToolPolicy": true,
        },
      },
    },
  },
}
```

When `runtimeToolPolicy` is enabled, the bundled policy extension registers an
OpenClaw trusted tool policy. It uses the same `policy.jsonc` requirements and
`TOOLS.md` evidence as `policy check`.

The runtime gate is enabled from OpenClaw config, not from `policy.jsonc`, so a
missing policy artifact still fails closed instead of disabling the gate.

The runtime gate:

- blocks tool calls if the enabled policy artifact is missing or does not match
  `expectedHash`;
- blocks tool calls if `expectedAttestationHash` is configured and the current
  policy evidence no longer matches the accepted clean policy check;
- blocks governed tool calls whose required metadata is missing or invalid;
- asks for approval for governed tools marked `risk:critical` or
  `IRREVERSIBLE_EXTERNAL`;
- otherwise lets the normal tool call path continue.

This is not a separate plugin loader path for doctor. The extension registers
the trusted tool policy when the policy extension is enabled, and the existing
tool runtime invokes the registered policy before regular `before_tool_call`
hooks.

## Exit Codes

| Command               | `0`                                                                           | `1`                                                        | `2`                          |
| --------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------- |
| `policy check`        | No findings at the threshold.                                                 | One or more findings met the threshold.                    | Argument or runtime failure. |
| `policy watch --once` | Current policy evidence matches the accepted attestation and has no findings. | Findings are present or the accepted attestation is stale. | Argument or runtime failure. |

## Related

- [Doctor lint mode](/cli/doctor#lint-mode)
- [Policy plugin reference](/plugins/reference/policy)
- [Path CLI](/cli/path)
