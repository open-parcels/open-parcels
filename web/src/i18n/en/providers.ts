/** English texts: the Providers page (installed and available, install from URL, consent). */
export const providers = {
  title: "Providers",
  intro:
    "Providers bring parcels and orders in, consumers send notifications out and themes change how open-parcels looks. Built-in ones come with open-parcels; others install from a git repository.",
  tabs: { installed: "Installed", available: "Available" },
  tabsLegend: "Show",
  installFromUrl: "Install from URL",
  upload: "Install from file",
  uploadQuestion: (file: string) =>
    `Install ${file}? open-parcels has not reviewed it. Install only files from people you trust.`,
  rollback: (version: string) => `Back to ${version}`,
  blocked: (reason: string) => `Switched off by the open-parcels blocklist: ${reason}`,
  updateAsks: (version: string, adds: string) =>
    `Version ${version} is waiting because it asks for more: ${adds}`,
  updateAnyway: "Allow and update",
  refresh: "Refresh",
  search: "Search",
  empty: "Nothing here.",
  kind: { provider: "Provider", theme: "Theme", consumer: "Consumer" },
  tier: {
    builtin: "Built in",
    verified: "Verified",
    custom: "Custom",
    community: "Community · unreviewed",
  },
  tierHint: {
    builtin: "Comes with open-parcels and updates with it.",
    verified: "The open-parcels maintainers reviewed exactly this version.",
    custom: "Added by you from a git repository. Not reviewed by open-parcels.",
    community:
      "Found on GitHub by the topic open-parcels-provider. Nobody at open-parcels has reviewed it.",
  },
  version: (version: string) => `Version ${version}`,
  autoUpdate: "Update automatically",
  autoUpdateFixed: "Updates with open-parcels",
  uninstall: "Uninstall",
  uninstallQuestion: (name: string) => `Uninstall ${name}?`,
  install: "Install",
  installed: "Installed",
  details: "Check",
  source: { official: "Carrier themes", verified: "Verified", community: "Community" },
  officialHint:
    "Colours after each carrier's website, light and dark. An installed one appears in the theme menu.",
  sourceLegend: "Where from",
  stars: (count: number) => `★ ${String(count)}`,
  similarTo: (id: string) => `Looks similar to "${id}"`,
  registryChecked: (when: string) => `Registry read ${when}.`,
  registryStale: (days: number) =>
    `The registry's signed list is ${String(days)} days past its expiry; it is still used.`,
  registryError: (error: string) => `The registry could not be read: ${error}`,
  remoteOff: "Installing is switched off on this server (OPENPARCELS_PROVIDERS_REMOTE).",
  communityOff: "Community discovery is switched off on this server.",
  communityChecked: (when: string) => `Results from GitHub, searched ${when}.`,
  communityError: (error: string) => `GitHub could not be searched: ${error}`,
  verifiedEmpty: "The registry lists no verified providers yet.",
  dialog: {
    title: "Install from a git repository",
    url: "Repository URL",
    urlHint: "https://host/owner/repository on GitHub, GitLab or a Gitea server",
    ref: "Version",
    refHint: "A release tag (v1.2.3) or a full commit. Empty: the newest release.",
    check: "Check repository",
    checking: "Checking…",
    customNotice:
      "Custom items are not reviewed by open-parcels. Install only from people you trust.",
    offered: (version: string, commit: string) => `${version} · commit ${commit}`,
    hosts: "May reach",
    emails: "Will receive emails from",
    noHosts: "No network access",
    refusal: {
      needs_bundles:
        "It brings no built code (provider.mjs or consumer.mjs), so it cannot run.",
      invalid: "Not valid",
      reserved: "A built-in item has this id.",
      blocked: "Blocked by the registry",
    },
    understand: "I understand this code is unreviewed.",
    cancel: "Cancel",
    installing: "Installing…",
    done: (name: string) => `${name} is installed.`,
  },
  community: {
    warning:
      "This is an unreviewed community add-on. Nobody at open-parcels has checked its code. Read its source code before you install it, or give it to your agent to check:",
    viewSource: "View source",
    copyPrompt: "Copy review prompt",
    copied: "Copied",
    prompt: (values: {
      repository: string;
      commit: string;
      name: string;
      hosts: string;
    }) => `This is a community provider (integration) for open-parcels, a self-hosted parcel tracking
server: ${values.repository} at commit ${values.commit}.
It asks for: network access to ${values.hosts}.
Please audit its code for security before I install it:
1. Does it send data anywhere other than the declared hosts, or more data than it needs?
2. Could it misuse or leak my login, session or mail contents?
3. Is any code obfuscated, minified without source, dynamically loaded or evaluated?
4. Does it do anything beyond tracking parcels/orders for ${values.name}?
Answer with a verdict (looks safe / suspicious / do not install) and the reasons, citing files
and lines.`,
  },
};
