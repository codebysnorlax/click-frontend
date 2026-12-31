import React, { useCallback, useImperativeHandle, useRef } from 'react';
import {
  Pressable,
  type StyleProp,
  View,
  type ViewStyle,
} from 'react-native';
import { useDissolve } from 'dissolve-ui';

export type DissolvingPreset =
  | 'dust'
  | 'sand'
  | 'ember'
  | 'pixel'
  | 'vortex'
  | 'shatter'
  | 'snap';

export interface DissolvingMessageHandle {
  trigger: () => Promise<void>;
}

export interface DissolvingMessageProps {
  children: React.ReactNode;
  onDelete: () => void;
  preset?: DissolvingPreset;
  duration?: number;
  triggerOn?: 'longPress' | 'press' | 'manual';
  style?: StyleProp<ViewStyle>;
}

export const DissolvingMessage = React.forwardRef<
  DissolvingMessageHandle,
  DissolvingMessageProps
>(function DissolvingMessage(
  {
    children,
    onDelete,
    preset = 'dust',
    duration = 700,
    triggerOn = 'longPress',
    style,
  },
  forwardedRef
) {
  const { ref, dissolving, dissolve } = useDissolve();
  const inFlightRef = useRef(false);

  const handleDelete = useCallback(async () => {
    if (dissolving || inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    try {
      await dissolve({ preset, duration });
      onDelete();
    } finally {
      inFlightRef.current = false;
    }
  }, [dissolve, dissolving, duration, onDelete, preset]);

  useImperativeHandle(
    forwardedRef,
    () => ({
      trigger: handleDelete,
    }),
    [handleDelete]
  );

  const content = (
    <View
      ref={ref}
      collapsable={false}
      style={[style, { opacity: dissolving ? 0 : 1 }]}
    >
      {children}
    </View>
  );

  if (triggerOn === 'manual') {
    return content;
  }

  return (
    <Pressable
      disabled={dissolving}
      delayLongPress={450}
      onLongPress={triggerOn === 'longPress' ? () => void handleDelete() : undefined}
      onPress={triggerOn === 'press' ? () => void handleDelete() : undefined}
    >
      {content}
    </Pressable>
  );
});
