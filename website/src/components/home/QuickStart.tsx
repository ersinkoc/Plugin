import { CodeBlock } from '@/components/code/CodeBlock';

const quickStartCode = `import { createKernel, type Plugin } from '@oxog/plugin';

const loggerPlugin: Plugin = {
  name: 'logger',
  version: '1.0.0',
  install(kernel) {
    kernel.log = (msg: string) => console.log('[LOG]', msg);
  },
  async onInit() {
    console.log('Logger initialized');
  }
};

const kernel = createKernel();
kernel.use(loggerPlugin);
await kernel.init(); // Logger initialized

kernel.log('Hello from plugin!'); // [LOG] Hello from plugin!`;

export function QuickStart() {
  return (
    <section className="py-20">
      <div className="container mx-auto max-w-6xl px-4">
        {/* Section header */}
        <div className="text-center mb-12">
          <h2 className="text-3xl md:text-4xl font-bold mb-4">Quick Start</h2>
          <p className="text-[hsl(var(--muted-foreground))] max-w-2xl mx-auto">
            Register a plugin, initialize the kernel, and use what the plugin installed.
          </p>
        </div>

        {/* Code block */}
        <div className="max-w-3xl mx-auto">
          <CodeBlock code={quickStartCode} language="typescript" filename="app.ts" />
        </div>
      </div>
    </section>
  );
}
