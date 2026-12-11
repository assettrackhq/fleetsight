// A row or a tile that opens something on a tap and offers what else can be done with it on a
// long press: the system's own context menu, the one Mail and Photos show, not a sheet drawn here.
import { type Href, Link } from 'expo-router';
import type { ReactElement } from 'react';
import type { SFSymbol } from './icon';

export interface MenuItem {
  title: string;
  icon?: SFSymbol;
  destructive?: boolean;
  onPress: () => void;
}

export function MenuLink({
  href,
  items,
  children,
}: {
  href: Href;
  items: MenuItem[];
  /** One pressable element: the link hands it the tap. */
  children: ReactElement;
}) {
  return (
    <Link href={href} asChild>
      <Link.Trigger>{children}</Link.Trigger>
      <Link.Menu>
        {items.map((item) => (
          <Link.MenuAction
            key={item.title}
            icon={item.icon}
            destructive={item.destructive}
            onPress={item.onPress}
          >
            {item.title}
          </Link.MenuAction>
        ))}
      </Link.Menu>
    </Link>
  );
}
