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
 * Unwrapped top-right camera status dot.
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
  const haloColor =
    state === 'blue'
      ? 'rgba(126, 182, 255, 0.28)'
      : state === 'red'
      ? 'rgba(194, 109, 109, 0.28)'
      : 'rgba(78, 159, 118, 0.28)';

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
      <View style={[styles.halo, { backgroundColor: haloColor }]}>
        <View style={[styles.dot, { backgroundColor: color }]} />
      </View>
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
  halo: {
    width: 14,
    height: 14,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});
