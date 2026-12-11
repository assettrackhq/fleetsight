import type { Preview } from '@storybook/react-vite';
import { useEffect } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { applyStoredAppearance, setAppearance } from '../src/app/appearance';
import { adoptLimits } from '../src/app/limits';
import { me } from '../src/mock/fixtures/people';
import '../src/styles/index.css';

applyStoredAppearance();
// A story is drawn without a session, so the limits a signed-in console would hold are the demo's.
adoptLimits(me.limits);

// Every /v1 call is answered from the console's own demo fleet, so a component that loads data
// renders it here as it does on demo.fleetsight.app.
const demo = import('../src/mock/demo').then(({ installDemo }) => installDemo());

const preview: Preview = {
  globalTypes: {
    theme: {
      description: 'Light or dark, as the console draws it',
      toolbar: { title: 'Theme', icon: 'mirror', items: ['light', 'dark'], dynamicTitle: true },
    },
  },
  initialGlobals: { theme: 'light' },
  loaders: [
    async () => {
      await demo;
      return {};
    },
  ],
  parameters: { layout: 'padded', controls: { expanded: true } },
  decorators: [
    (Story, { globals }) => {
      const theme = globals.theme === 'dark' ? 'dark' : 'light';
      useEffect(() => {
        // Through the console's own store, so what reads the theme (the sidebar's row) follows.
        setAppearance({ theme });
      }, [theme]);
      return (
        <MemoryRouter>
          <div className="min-h-screen bg-background p-4 text-foreground">
            <Story />
          </div>
        </MemoryRouter>
      );
    },
  ],
};

export default preview;
