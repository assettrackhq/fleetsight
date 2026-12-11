// Where words are typed: a labelled field, and the search bar a list wears under its title.
import { useState } from 'react';
import { TextInput, type TextInputProps, View } from 'react-native';
import { RADIUS, SPACE, TOUCH, TYPE, useTheme } from '@/theme';
import { Txt } from './base';
import { Icon } from './icon';

export interface FieldProps {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  secure?: boolean;
  keyboard?: TextInputProps['keyboardType'];
  autoCapitalize?: TextInputProps['autoCapitalize'];
  /** What the Keychain is being asked for, which is the whole of iOS autofill. */
  fill?: TextInputProps['textContentType'];
  /** `next` moves on, `go` submits: the key reads as what it does. */
  returnKey?: TextInputProps['returnKeyType'];
  onSubmitEditing?: () => void;
  multiline?: boolean;
}

/**
 * A labelled field on the fill colour, not in a box. iOS stopped drawing a border round an input
 * years ago: a field is a lighter rectangle, and the focus ring is the caret.
 */
export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  secure,
  keyboard = 'default',
  autoCapitalize = 'none',
  fill,
  returnKey,
  onSubmitEditing,
  multiline,
}: FieldProps) {
  const { c } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: SPACE.xs + 2 }}>
      <Txt face="footnote" tone="muted">
        {label}
      </Txt>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={c.faint}
        secureTextEntry={secure}
        keyboardType={keyboard}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        textContentType={fill}
        returnKeyType={returnKey}
        submitBehavior={returnKey === 'next' ? 'submit' : 'blurAndSubmit'}
        multiline={multiline}
        accessibilityLabel={label}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          backgroundColor: c.subtle,
          borderRadius: RADIUS.md,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: focused ? c.accent : 'transparent',
          color: c.foreground,
          fontSize: TYPE.body.fontSize,
          letterSpacing: TYPE.body.letterSpacing,
          minHeight: multiline ? TOUCH * 2 : TOUCH,
          textAlignVertical: multiline ? 'top' : 'center',
          paddingHorizontal: SPACE.md,
          paddingVertical: SPACE.md,
        }}
        onSubmitEditing={onSubmitEditing}
      />
    </View>
  );
}

/** The search bar UIKit puts under a navigation title: a fill, a magnifier, and a way out. */
export function Search({
  value,
  onChangeText,
  placeholder = 'Search',
}: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
}) {
  const { c } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: SPACE.xs + 2,
        backgroundColor: c.subtle,
        borderRadius: RADIUS.md,
        borderCurve: 'continuous',
        height: 36,
        paddingHorizontal: SPACE.sm,
      }}
    >
      <Icon name="magnifyingglass" size={16} tone="muted" weight="medium" />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={c.mutedForeground}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
        returnKeyType="search"
        accessibilityLabel={placeholder}
        style={{
          flex: 1,
          color: c.foreground,
          fontSize: TYPE.body.fontSize,
          letterSpacing: TYPE.body.letterSpacing,
          padding: 0,
        }}
      />
    </View>
  );
}
