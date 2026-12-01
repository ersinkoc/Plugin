import { CodeBlock } from '@/components/code/CodeBlock';

const basicPluginCode = `import type { Plugin } from '@oxog/plugin';

const myPlugin: Plugin = {
  name: 'my-plugin',
  version: '1.0.0',

  // Called synchronously by kernel.use()
  install(kernel) {
    kernel.myFeature = { ready: false };
  },

  // Called during kernel.init(), in dependency order; receives the context
  async onInit(context) {
    await loadResources(context);
  },

  // Called during kernel.destroy() or when the plugin is unregistered
  async onDestroy() {
    await cleanup();
  },

  // Called when one of this plugin's hooks throws
  onError(error) {
    console.error('Plugin error:', error);
  }
};`;

const pluginWithDepsCode = `const databasePlugin: Plugin = {
  name: 'database',
  version: '1.0.0',
  install(kernel) {
    kernel.db = createDatabase();
  },
  async onInit() {
    console.log('database ready');
  }
};

const cachePlugin: Plugin = {
  name: 'cache',
  version: '1.0.0',
  dependencies: ['database'], // Depends on database
  install(kernel) {
    // install() runs as soon as use() is called, so kernel.db exists
    // here only because the database plugin was registered first
    kernel.cache = createCache(kernel.db);
  },
  async onInit() {
    console.log('cache ready');
  }
};

const kernel = createKernel();
kernel.use(databasePlugin);
kernel.use(cachePlugin);

// init() calls onInit in dependency order, regardless of registration order:
// database ready
// cache ready
await kernel.init();`;

const pluginFactoryCode = `import { createKernel, definePlugin } from '@oxog/plugin';

interface LoggerOptions {
  level: 'debug' | 'info' | 'warn' | 'error';
  prefix?: string;
}

const createLoggerPlugin = definePlugin((options: LoggerOptions) => ({
  name: 'logger',
  version: '1.0.0',
  install(kernel) {
    const prefix = options.prefix || '[LOG]';
    kernel.logger = {
      debug: (...args: unknown[]) =>
        options.level === 'debug' && console.log(prefix, ...args),
      info: (...args: unknown[]) =>
        ['debug', 'info'].includes(options.level) && console.info(prefix, ...args),
      error: (...args: unknown[]) => console.error(prefix, ...args),
    };
  }
}));

// Use the factory
const kernel = createKernel();
kernel.use(createLoggerPlugin({ level: 'info', prefix: '[APP]' }));
kernel.logger.info('ready'); // [APP] ready`;

const pluginQueriesCode = `// Using databasePlugin and cachePlugin from above
const kernel = createKernel();
kernel.use(databasePlugin).use(cachePlugin);

// Check if plugin is registered
if (kernel.hasPlugin('cache')) {
  console.log('Cache is available');
}

// Get plugin by name
const cache = kernel.getPlugin('cache');
if (cache) {
  console.log(\`cache v\${cache.version}\`); // cache v1.0.0
}

// List all plugins
const plugins = kernel.listPlugins();
console.log(\`\${plugins.length} plugins registered\`); // 2 plugins registered

// Get plugin names (registration order)
const names = kernel.getPluginNames();
// ['database', 'cache']

// Get dependency graph
const graph = kernel.getDependencyGraph();
// { database: [], cache: ['database'] }`;

export function Plugins() {
  return (
    <article className="prose prose-invert max-w-none">
      <h1 className="text-3xl font-bold mb-6">Plugins</h1>
      
      <p className="text-[hsl(var(--muted-foreground))] text-lg mb-8">
        Plugins are the building blocks of your application. They extend the kernel's 
        functionality and can communicate with each other through events.
      </p>

      <h2 className="text-2xl font-semibold mt-12 mb-4">Plugin Structure</h2>
      <p className="text-[hsl(var(--muted-foreground))] mb-4">
        A plugin is an object with a name, version, and optional lifecycle hooks:
      </p>
      <CodeBlock code={basicPluginCode} language="typescript" filename="my-plugin.ts" />

      <h3 className="text-xl font-semibold mt-8 mb-4">Lifecycle Phases</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[hsl(var(--border))]">
              <th className="text-left py-2 pr-4">Phase</th>
              <th className="text-left py-2 pr-4">Method</th>
              <th className="text-left py-2">Description</th>
            </tr>
          </thead>
          <tbody className="text-[hsl(var(--muted-foreground))]">
            <tr className="border-b border-[hsl(var(--border))]">
              <td className="py-2 pr-4 font-semibold text-[hsl(var(--foreground))]">Install</td>
              <td className="py-2 pr-4 font-mono">install(kernel)</td>
              <td className="py-2">Sync, called on kernel.use()</td>
            </tr>
            <tr className="border-b border-[hsl(var(--border))]">
              <td className="py-2 pr-4 font-semibold text-[hsl(var(--foreground))]">Init</td>
              <td className="py-2 pr-4 font-mono">onInit(context)</td>
              <td className="py-2">Sync or async, called on kernel.init() (or right after use() once the kernel is ready)</td>
            </tr>
            <tr className="border-b border-[hsl(var(--border))]">
              <td className="py-2 pr-4 font-semibold text-[hsl(var(--foreground))]">Destroy</td>
              <td className="py-2 pr-4 font-mono">onDestroy()</td>
              <td className="py-2">Sync or async, called on kernel.destroy() or unregister</td>
            </tr>
            <tr className="border-b border-[hsl(var(--border))]">
              <td className="py-2 pr-4 font-semibold text-[hsl(var(--foreground))]">Error</td>
              <td className="py-2 pr-4 font-mono">onError(error)</td>
              <td className="py-2">Called when this plugin errors</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2 className="text-2xl font-semibold mt-12 mb-4">Plugin Dependencies</h2>
      <p className="text-[hsl(var(--muted-foreground))] mb-4">
        Plugins can declare dependencies on other plugins. <code className="text-[hsl(var(--primary))]">onInit()</code> hooks
        run in dependency order; <code className="text-[hsl(var(--primary))]">install()</code> runs immediately on
        <code className="text-[hsl(var(--primary))]">use()</code>, in registration order:
      </p>
      <CodeBlock code={pluginWithDepsCode} language="typescript" />

      <h2 className="text-2xl font-semibold mt-12 mb-4">Plugin Factories</h2>
      <p className="text-[hsl(var(--muted-foreground))] mb-4">
        Use the <code className="text-[hsl(var(--primary))]">definePlugin</code> helper to create 
        configurable plugins:
      </p>
      <CodeBlock code={pluginFactoryCode} language="typescript" />

      <h2 className="text-2xl font-semibold mt-12 mb-4">Plugin Queries</h2>
      <p className="text-[hsl(var(--muted-foreground))] mb-4">
        Query and inspect registered plugins:
      </p>
      <CodeBlock code={pluginQueriesCode} language="typescript" />
    </article>
  );
}
