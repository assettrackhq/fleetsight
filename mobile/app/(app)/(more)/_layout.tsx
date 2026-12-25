import { Stack } from 'expo-router';
import { ColdLinkBack } from '@/navigation/ColdLinkBack';
import { to } from '@/navigation/routes';
import { useTheme } from '@/theme';
import { stackLook } from '@/ui/stack';

const back = () => <ColdLinkBack fallback={to('more')} />;

export default function MoreStack() {
  const { c } = useTheme();
  return (
    <Stack screenOptions={stackLook(c)}>
      <Stack.Screen name="more/index" options={{ title: 'More', headerLargeTitle: true }} />
      <Stack.Screen name="more/zones" options={{ title: 'Zones', headerLeft: back }} />
      <Stack.Screen name="more/zone/[id]" options={{ title: 'Zone', headerLeft: back }} />
      <Stack.Screen name="more/drivers" options={{ title: 'Drivers', headerLeft: back }} />
      <Stack.Screen name="more/alert-rules" options={{ title: 'Alert rules', headerLeft: back }} />
      <Stack.Screen
        name="more/alert-rule/[id]"
        options={{ title: 'Alert rule', headerLeft: back }}
      />
      <Stack.Screen
        name="more/sensor-templates"
        options={{ title: 'Sensor templates', headerLeft: back }}
      />
      <Stack.Screen
        name="more/sensor-template/[id]"
        options={{ title: 'Sensor template', headerLeft: back }}
      />
      <Stack.Screen name="more/driver/[id]" options={{ title: 'Driver', headerLeft: back }} />
      <Stack.Screen name="more/finding" options={{ title: 'Search records', headerLeft: back }} />
      <Stack.Screen name="more/help" options={{ title: 'Help & About', headerLeft: back }} />
      <Stack.Screen name="more/about" options={{ title: 'Legal notice', headerLeft: back }} />
      <Stack.Screen name="more/tacho" options={{ title: 'Tachograph', headerLeft: back }} />
      <Stack.Screen name="more/reports" options={{ title: 'Reports', headerLeft: back }} />
      <Stack.Screen name="more/report/[id]" options={{ title: 'Report', headerLeft: back }} />
      <Stack.Screen name="more/dashboards" options={{ title: 'Dashboards', headerLeft: back }} />
      <Stack.Screen name="more/dashboard/[id]" options={{ title: 'Dashboard', headerLeft: back }} />
      <Stack.Screen name="more/account" options={{ title: 'Account', headerLeft: back }} />
      <Stack.Screen name="more/profile" options={{ title: 'Profile', headerLeft: back }} />
      <Stack.Screen name="more/password" options={{ title: 'Password', headerLeft: back }} />
      <Stack.Screen name="more/email" options={{ title: 'Email', headerLeft: back }} />
      <Stack.Screen name="more/units" options={{ title: 'Units', headerLeft: back }} />
      <Stack.Screen name="more/appearance" options={{ title: 'Appearance', headerLeft: back }} />
    </Stack>
  );
}
