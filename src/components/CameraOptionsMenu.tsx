import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { brandColors, radii, spacing, typography } from '../theme/tokens';
import type {
  CameraAspectOption,
  CameraFlashOption,
  CameraGridOption,
  CameraTimerOption,
} from '../types/click';

type SubMenuKind = 'aspect' | 'timer' | 'flash' | 'focus' | null;

export type CameraFocusMode = 'auto' | 'manual';

interface CameraOptionsMenuProps {
  aspectRatio: CameraAspectOption;
  timerSeconds: CameraTimerOption;
  flashMode: CameraFlashOption;
  gridMode: CameraGridOption;
  focusMode: CameraFocusMode;
  onChangeAspectRatio: (next: CameraAspectOption) => void;
  onChangeTimerSeconds: (next: CameraTimerOption) => void;
  onChangeFlashMode: (next: CameraFlashOption) => void;
  onChangeGridMode: (next: CameraGridOption) => void;
  onChangeFocusMode: (next: CameraFocusMode) => void;
  onOpenSettings: () => void;
  onInteract?: () => void;
}

const ASPECT_OPTIONS: CameraAspectOption[] = ['Full', '9:16', '3:4', '1:1'];
const TIMER_OPTIONS: { label: string; value: CameraTimerOption }[] = [
  { label: 'Off', value: 0 },
  { label: '3s', value: 3 },
  { label: '5s', value: 5 },
  { label: '10s', value: 10 },
];
const FLASH_OPTIONS: { label: string; value: CameraFlashOption }[] = [
  { label: 'Off', value: 'off' },
  { label: 'On', value: 'on' },
  { label: 'Auto', value: 'auto' },
];
const FOCUS_OPTIONS: { label: string; value: CameraFocusMode }[] = [
  { label: 'Auto', value: 'auto' },
  { label: 'Manual', value: 'manual' },
];

/**
 * Top-left expandable camera options menu matching `camera_options_open/screen.png`.
 */
export const CameraOptionsMenu: React.FC<CameraOptionsMenuProps> = ({
  aspectRatio,
  timerSeconds,
  flashMode,
  gridMode,
  focusMode,
  onChangeAspectRatio,
  onChangeTimerSeconds,
  onChangeFlashMode,
  onChangeGridMode,
  onChangeFocusMode,
  onOpenSettings,
  onInteract,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [activeSubMenu, setActiveSubMenu] = useState<SubMenuKind>(null);

  const toggleMain = () => {
    onInteract?.();
    setExpanded((prev) => {
      if (prev) setActiveSubMenu(null);
      return !prev;
    });
  };

  const toggleSubMenu = (kind: Exclude<SubMenuKind, null>) => {
    onInteract?.();
    setActiveSubMenu((prev) => (prev === kind ? null : kind));
  };

  const flashIconName =
    flashMode === 'on'
      ? 'flash'
      : flashMode === 'auto'
      ? 'flash-outline'
      : 'flash-off-outline';

  return (
    <View style={styles.container}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={expanded ? 'Collapse camera options' : 'Expand camera options'}
        onPress={toggleMain}
        hitSlop={12}
        style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
      >
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={20}
          color={brandColors.glassWhite}
          style={styles.iconShadow}
        />
      </Pressable>

      {expanded && (
        <View style={styles.stack}>
          {/* Aspect Ratio */}
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Aspect ratio"
              onPress={() => toggleSubMenu('aspect')}
              hitSlop={8}
              style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
            >
              <Ionicons
                name="crop-outline"
                size={20}
                color={activeSubMenu === 'aspect' ? brandColors.syncSage : brandColors.glassWhite}
                style={styles.iconShadow}
              />
            </Pressable>

            {activeSubMenu === 'aspect' && (
              <View style={styles.inlineChoices}>
                <View style={styles.divider} />
                {ASPECT_OPTIONS.map((opt) => {
                  const selected = aspectRatio === opt;
                  return (
                    <Pressable
                      key={opt}
                      accessibilityRole="button"
                      onPress={() => {
                        onInteract?.();
                        onChangeAspectRatio(opt);
                      }}
                      style={styles.choiceItem}
                    >
                      <Text
                        style={[
                          typography.labelMd,
                          styles.choiceText,
                          selected ? styles.choiceSelected : styles.choiceUnselected,
                        ]}
                      >
                        {opt}
                      </Text>
                      {selected && <View style={styles.activeUnderline} />}
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>

          {/* Timer */}
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Timer"
              onPress={() => toggleSubMenu('timer')}
              hitSlop={8}
              style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
            >
              <Ionicons
                name="timer-outline"
                size={20}
                color={
                  activeSubMenu === 'timer' || timerSeconds > 0
                    ? brandColors.syncSage
                    : brandColors.glassWhite
                }
                style={styles.iconShadow}
              />
            </Pressable>

            {activeSubMenu === 'timer' && (
              <View style={styles.inlineChoices}>
                <View style={styles.divider} />
                {TIMER_OPTIONS.map((opt) => {
                  const selected = timerSeconds === opt.value;
                  return (
                    <Pressable
                      key={opt.label}
                      accessibilityRole="button"
                      onPress={() => {
                        onInteract?.();
                        onChangeTimerSeconds(opt.value);
                      }}
                      style={styles.choiceItem}
                    >
                      <Text
                        style={[
                          typography.labelMd,
                          styles.choiceText,
                          selected ? styles.choiceSelected : styles.choiceUnselected,
                        ]}
                      >
                        {opt.label}
                      </Text>
                      {selected && <View style={styles.activeUnderline} />}
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>

          {/* Flash */}
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Flash mode"
              onPress={() => toggleSubMenu('flash')}
              hitSlop={8}
              style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
            >
              <Ionicons
                name={flashIconName}
                size={20}
                color={
                  activeSubMenu === 'flash' || flashMode !== 'off'
                    ? brandColors.syncSage
                    : brandColors.glassWhite
                }
                style={styles.iconShadow}
              />
            </Pressable>

            {activeSubMenu === 'flash' && (
              <View style={styles.inlineChoices}>
                <View style={styles.divider} />
                {FLASH_OPTIONS.map((opt) => {
                  const selected = flashMode === opt.value;
                  return (
                    <Pressable
                      key={opt.label}
                      accessibilityRole="button"
                      onPress={() => {
                        onInteract?.();
                        onChangeFlashMode(opt.value);
                      }}
                      style={styles.choiceItem}
                    >
                      <Text
                        style={[
                          typography.labelMd,
                          styles.choiceText,
                          selected ? styles.choiceSelected : styles.choiceUnselected,
                        ]}
                      >
                        {opt.label}
                      </Text>
                      {selected && <View style={styles.activeUnderline} />}
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>

          {/* Focus (Auto / Manual tap-to-lock) */}
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Focus mode"
              onPress={() => toggleSubMenu('focus')}
              hitSlop={8}
              style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
            >
              <Ionicons
                name="scan-outline"
                size={20}
                color={
                  activeSubMenu === 'focus' || focusMode === 'manual'
                    ? brandColors.syncSage
                    : brandColors.glassWhite
                }
                style={styles.iconShadow}
              />
            </Pressable>

            {activeSubMenu === 'focus' && (
              <View style={styles.inlineChoices}>
                <View style={styles.divider} />
                {FOCUS_OPTIONS.map((opt) => {
                  const selected = focusMode === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      accessibilityRole="button"
                      onPress={() => {
                        onInteract?.();
                        onChangeFocusMode(opt.value);
                      }}
                      style={styles.choiceItem}
                    >
                      <Text
                        style={[
                          typography.labelMd,
                          styles.choiceText,
                          selected ? styles.choiceSelected : styles.choiceUnselected,
                        ]}
                      >
                        {opt.label}
                      </Text>
                      {selected && <View style={styles.activeUnderline} />}
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>

          {/* Grid (one-tap toggle) */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gridMode === '3x3' ? 'Hide 3x3 grid' : 'Show 3x3 grid'}
            accessibilityState={{ selected: gridMode === '3x3' }}
            onPress={() => {
              onInteract?.();
              onChangeGridMode(gridMode === '3x3' ? 'off' : '3x3');
            }}
            hitSlop={8}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <Ionicons
              name="grid-outline"
              size={19}
              color={gridMode === '3x3' ? brandColors.syncSage : brandColors.glassWhite}
              style={styles.iconShadow}
            />
          </Pressable>

          {/* Settings */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open Settings"
            onPress={() => {
              setExpanded(false);
              setActiveSubMenu(null);
              onOpenSettings();
            }}
            hitSlop={8}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <Ionicons
              name="settings-outline"
              size={20}
              color={brandColors.glassWhite}
              style={styles.iconShadow}
            />
          </Pressable>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: 'flex-start',
  },
  stack: {
    marginTop: spacing.gutterMd,
    gap: spacing.gutterMd,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.72,
    transform: [{ scale: 0.94 }],
  },
  iconShadow: {
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  inlineChoices: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: spacing.gutterSm,
    gap: spacing.gutterMd,
    paddingVertical: 4,
  },
  divider: {
    width: 1,
    height: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    marginRight: 2,
  },
  choiceItem: {
    paddingVertical: 2,
    alignItems: 'center',
  },
  choiceText: {
    textShadowColor: 'rgba(0, 0, 0, 0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  choiceSelected: {
    color: '#FFFFFF',
  },
  choiceUnselected: {
    color: 'rgba(255, 255, 255, 0.65)',
  },
  activeUnderline: {
    marginTop: 2,
    height: 1.5,
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 1,
  },
});
