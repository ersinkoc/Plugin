export const PACKAGE_NAME = '@oxog/plugin';
export const PACKAGE_SHORT_NAME = 'plugin';
export const GITHUB_REPO = 'ersinkoc/Plugin';
export const NPM_PACKAGE = '@oxog/plugin';
export const VERSION = '1.2.0';
export const DESCRIPTION = 'Micro-kernel plugin system for the @oxog ecosystem with typed events, lifecycle hooks, and dependency resolution.';
export const DOMAIN = 'plugin.oxog.dev';

export const NAV_ITEMS = [
  { label: 'Docs', href: '/docs' },
  { label: 'API', href: '/api' },
  { label: 'Examples', href: '/examples' },
];

export const SIDEBAR_ITEMS = [
  {
    title: 'Getting Started',
    items: [
      { label: 'Introduction', href: '/docs' },
      { label: 'Installation', href: '/docs/getting-started' },
    ],
  },
  {
    title: 'Core Concepts',
    items: [
      { label: 'Kernel', href: '/docs/kernel' },
      { label: 'Plugins', href: '/docs/plugins' },
      { label: 'Events', href: '/docs/events' },
      { label: 'Dependencies', href: '/docs/dependencies' },
    ],
  },
  {
    title: 'Advanced',
    items: [
      { label: 'Error Handling', href: '/docs/error-handling' },
      { label: 'Context', href: '/docs/context' },
      { label: 'Advanced Patterns', href: '/docs/advanced' },
    ],
  },
];

export const FEATURES = [
  {
    title: 'One Small Dependency',
    description: 'Depends only on @oxog/types (shared types and error classes), which has no dependencies of its own.',
    icon: 'Sparkles',
  },
  {
    title: 'Type-Safe',
    description: 'Full TypeScript support with end-to-end type inference. Catch errors at compile time, not runtime.',
    icon: 'Shield',
  },
  {
    title: 'Plugin System',
    description: 'Micro-kernel architecture: plugins install features onto the kernel and share context.',
    icon: 'Puzzle',
  },
  {
    title: 'Event Bus',
    description: 'Type-safe event bus with wildcard support. Plugin-to-plugin communication made simple.',
    icon: 'Radio',
  },
  {
    title: 'Lifecycle Hooks',
    description: 'Full control over plugin lifecycle. Install, initialize, and destroy with async support.',
    icon: 'RefreshCw',
  },
  {
    title: 'Dependency Resolution',
    description: 'Plugins are initialized in dependency order. Missing and circular dependencies are reported.',
    icon: 'GitBranch',
  },
];
