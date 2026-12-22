# Phase 2 results

## Step 0: terms and name (2026-12-22)

Not legal advice: a reading of the public pages on this date. They have changed several times in
2026, so check them again just before launch.

**Name.** `kibitzer` is not taken on npm.

**What Anthropic's pages say**

- [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance): Anthropic does not
  permit third-party developers "to offer Claude.ai login into their own applications, or to route
  requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users", nor to
  collect or store credentials. Developers building products "should use API key authentication".
- The same page says this does not "prevent an end user from signing in to the unmodified Claude
  Code binary with their own Claude subscription". Running Claude Code in a product requires the
  Commercial Terms, the unmodified binary, every built-in sign-in method left available, and each
  user paying for their own usage.
- [Agent SDK with a Claude plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan):
  `claude -p` signed in with a plan counts against the plan's limits. A change to that was
  announced for June 2026 and paused.
- Names: a product may say in plain text that it runs Claude Code, but not use Anthropic's names
  or logos in its own name or logo, or suggest an endorsement.

**How Kibitzer stands**

- In its favour: it launches the `claude` the user installed, unmodified, on their own computer;
  it has no login, never reads or stores credentials, and does not resell usage.
- Unclear: whether an app that launches `claude -p` counts as "routing requests through plan
  credentials on behalf of users". The pages do not address a local open source app like this one.
- Practical risk: Anthropic can enforce without notice, and another agent's users report since
  November that its turns are refused as third-party usage (second-hand; `claude -p` reportedly
  still works).

**Consequences for the launch**

- Ask Anthropic before announcing it.
- Kibitzer uses whatever sign-in the user's Claude Code has. Document the API key as an equal
  option, and check in step 3 that it works (`--setting-sources ""` skips keys configured in
  Claude Code's settings files).
- Do not promise "use your subscription" as the headline; say that it runs your own Claude Code.
- Never add a login screen or handle tokens.
