import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { statusDotColors } from '../theme/tokens';

export type StatusDotState = 'blue' | 'red' | 'green';

interface StatusDotProps {
  state: StatusDotState;
  onPress?: () => void;
  accessibilityLabel?: string;
}

/**
 * Bare, crisp top-right camera status dot.
 * Priority:
 * - Blue: waiting or uploading photo count > 0
 * - Red: unpaired or server unreachable with 0 pending uploads
 * - Green: paired, reachable, and 0 pending uploads
 */
export const StatusDot: React.FC<StatusDotProps> = ({
  state,
  onPress,
  accessibilityLabel = 'Sync and connection status',
}) => {
  const color = statusDotColors[state];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      hitSlop={14}
      style={({ pressed }) => [
        styles.touchTarget,
        { opacity: pressed ? 0.72 : 1 },
      ]}
    >
      <View style={[styles.dot, { backgroundColor: color }]} />
    </Pressable>
  );
};

const styles = StyleSheet.create({
  touchTarget: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
});
