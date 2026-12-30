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
  style?: StyleProp<ViewStyle>;
}

export const DissolvingMessage = React.forwardRef<
  DissolvingMessageHandle,
  DissolvingMessageProps
>(function DissolvingMessage(
  { children, onDelete, preset = 'dust', duration = 700, style },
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

  return (
    <Pressable disabled={dissolving} onPress={() => void handleDelete()}>
      <View
        ref={ref}
        collapsable={false}
        style={[style, { opacity: dissolving ? 0 : 1 }]}
      >
        {children}
      </View>
    </Pressable>
  );
});
