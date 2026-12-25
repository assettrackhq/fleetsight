import type { Href } from 'expo-router';
import { useTheme } from '@/theme';
import { Icon, Tap } from '@/ui';
import { type HeaderProps, useBack } from './back';

export function ColdLinkBack({ fallback = '/', ...props }: HeaderProps & { fallback?: Href }) {
  const { c } = useTheme();
  return (
    <Tap onPress={useBack(fallback, props.canGoBack)} label="Back">
      <Icon
        name="chevron.left"
        size={22}
        colour={typeof props.tintColor === 'string' ? props.tintColor : c.accent}
      />
    </Tap>
  );
}
