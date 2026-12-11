import type { StorybookConfig } from '@storybook/react-vite';

// The console's own vite.config.ts is merged in, so the `@` alias, Tailwind and the Paraglide
// compiler work in a story exactly as in the app.
const config: StorybookConfig = {
  framework: '@storybook/react-vite',
  stories: ['../src/**/*.stories.tsx'],
  core: { disableTelemetry: true },
};

export default config;
