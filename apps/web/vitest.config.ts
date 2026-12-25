import { mergeConfig } from 'vite';
import { configDefaults, defineConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// Files that mock a module or keep module state cannot share a module graph with their
// neighbours: they keep their own graph per file. Everything else shares one graph per
// worker, which is most of the suite's time.
const OWN_GRAPH = [
  'api/client.test.ts',
  'api/poll.test.ts',
  'app/measurement.test.ts',
  'app/nav.test.ts',
  'components/domain/DriverScopeRows.test.tsx',
  'components/domain/FindBar.test.tsx',
  'components/domain/MessageDetails.test.tsx',
  'components/domain/ShareLinks.test.tsx',
  'components/domain/Player/stream.test.tsx',
  'components/domain/chrome.test.tsx',
  'components/domain/glide.test.ts',
  'components/domain/modules/media.test.tsx',
  'components/domain/recording.test.ts',
  'components/domain/shareDays.test.tsx',
  'components/domain/vehicle-cue.test.ts',
  'components/domain/vehicle-icon.test.tsx',
  'components/domain/vehicle.test.ts',
  'components/nav.go.test.tsx',
  'components/ui/setting-rows/base.test.tsx',
  'lib/keys.test.ts',
  'lib/searchParams.test.tsx',
  'organizationZone.test.tsx',
  'readerZone.test.tsx',
  'screens/Device.test.tsx',
  'screens/account/keys.test.tsx',
  'screens/account/passkeys.test.tsx',
  'screens/log/auditText.test.ts',
  'screens/log/index.test.tsx',
  'screens/monitoring/EventPane.test.tsx',
  'screens/monitoring/UnitCard.test.tsx',
  'screens/monitoring/live/index.test.tsx',
  'screens/monitoring/live/watched.test.tsx',
  'screens/monitoring/noCamera.test.tsx',
  'screens/monitoring/replay/lane.test.tsx',
  'screens/monitoring/replay/still.test.ts',
  'screens/monitoring/replay/tools.test.tsx',
  'screens/objects/Shell.test.tsx',
  'screens/objects/Tacho/sync.test.tsx',
  'screens/objects/UnitViews/index.test.tsx',
  'screens/reports/ReportList.test.tsx',
  'screens/reports/export.test.ts',
  'screens/reports/time.test.ts',
  'screens/settings/CommandTemplates/editor.test.tsx',
  'screens/settings/CommandTemplates/results.test.tsx',
  'screens/settings/Alerts/actions.test.tsx',
  'screens/settings/Alerts/panel-input.test.tsx',
  'screens/settings/Alerts/panel.test.tsx',
  'screens/settings/Appearance.test.tsx',
  'screens/settings/Charts.test.tsx',
  'screens/settings/General.test.tsx',
  'screens/settings/Notifications.quiet.test.tsx',
  'screens/settings/Notifications.test.tsx',
  'screens/settings/People/panel.test.tsx',
  'screens/settings/SectionHead.test.tsx',
  'screens/settings/Shell.test.tsx',
  'screens/settings/TimeAlerts.test.tsx',
  'screens/settings/Trash/trash.test.tsx',
  'screens/settings/index.test.tsx',
  'screens/settings/listScreens.test.tsx',
  'screens/unit/UnitSettings.test.ts',
  'screens/unit/alerts.test.ts',
  'screens/unit/commands/picker.test.tsx',
  'screens/unit/commands/send.test.ts',
  'screens/unit/general/data/noCamera.test.tsx',
  'screens/unit/general/data/report.test.ts',
  'screens/unit/general/data/stale-units.test.ts',
  'screens/unit/general/views.test.ts',
  'screens/unit/sensors/api.test.ts',
  'screens/video/Library/panel.test.tsx',
];

// Coverage counts the console's own source, not tests, test helpers, stories, generated Paraglide
// messages or type declarations. src/mock/** stays included: the demo build ships it from main.tsx.
export default defineConfig(
  mergeConfig(viteConfig, {
    test: {
      pool: 'threads',
      maxWorkers: 2,
      projects: [
        {
          extends: true,
          test: {
            name: 'shared',
            isolate: false,
            exclude: [...configDefaults.exclude, ...OWN_GRAPH.map((file) => `src/${file}`)],
          },
        },
        {
          extends: true,
          test: {
            name: 'own',
            isolate: true,
            include: OWN_GRAPH.map((file) => `src/${file}`),
          },
        },
      ],
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,tsx}'],
        exclude: [
          'src/**/*.test.{ts,tsx}',
          'src/**/*.d.ts',
          'src/**/*.stories.{ts,tsx}',
          'src/paraglide/**',
          'src/stories/**',
          'src/test/**',
        ],
      },
    },
  }),
);
