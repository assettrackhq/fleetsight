// Where words are typed: a labelled field, and the search bar a list wears under its title.

import type { ComponentRef, ReactNode, Ref } from 'react';
import { useState } from 'react';
import { TextInput, type TextInputProps, View } from 'react-native';
import { GUTTER, RADIUS, SPACE, TOUCH, TYPE, useTheme } from '@/theme';
import { Row, Txt } from './base';
import { Icon } from './icon';

// What every input shares with the body text beside it.
const TYPED = {
  fontSize: TYPE.body.fontSize,
  letterSpacing: TYPE.body.letterSpacing,
} as const;

export interface FieldProps {
  /** For a form that moves focus to the next field when the keyboard's Next key is pressed. */
  ref?: Ref<ComponentRef<typeof TextInput>>;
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
  ref,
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
        ref={ref}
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
        testID={label}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          backgroundColor: c.subtle,
          borderRadius: RADIUS.md,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: focused ? c.accent : 'transparent',
          ...TYPED,
          color: c.foreground,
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

/**
 * A field as one row of a group, the way Settings edits a name: the label where a row's title
 * goes and the value typed in on the right. Without a label the value takes the row.
 */
export function RowField({
  label,
  value,
  onChangeText,
  placeholder,
  autoCapitalize = 'none',
  trailing,
  accessibilityLabel,
}: {
  label?: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  autoCapitalize?: TextInputProps['autoCapitalize'];
  trailing?: ReactNode;
  accessibilityLabel?: string;
}) {
  const { c } = useTheme();
  return (
    <Row
      gap={SPACE.md}
      style={{ minHeight: TOUCH, paddingHorizontal: GUTTER, paddingVertical: SPACE.sm }}
    >
      {label ? <Txt face="body">{label}</Txt> : null}
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder ?? label}
        placeholderTextColor={c.faint}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        clearButtonMode="while-editing"
        accessibilityLabel={accessibilityLabel ?? label}
        style={{
          flex: 1,
          alignSelf: 'stretch',
          textAlign: label ? 'right' : 'left',
          ...TYPED,
          color: label ? c.mutedForeground : c.foreground,
          padding: 0,
        }}
      />
      {trailing}
    </Row>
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
        // The pill and height of the system search bar in a navigation header, which Fleet wears.
        borderRadius: RADIUS.pill,
        borderCurve: 'continuous',
        height: TOUCH,
        paddingHorizontal: SPACE.md,
      }}
    >
      <Icon name="magnifyingglass" size={17} tone="muted" weight="medium" />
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
          ...TYPED,
          flex: 1,
          color: c.foreground,
          padding: 0,
        }}
      />
    </View>
  );
}
