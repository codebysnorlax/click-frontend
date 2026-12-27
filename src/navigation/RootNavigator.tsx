import React from 'react';
import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAppState } from '../context/AppStateContext';
import { CameraScreen } from '../screens/CameraScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { TempCacheGridScreen } from '../screens/TempCacheGridScreen';
import { getTheme } from '../theme/tokens';
import type { RootStackParamList } from '../types/click';

const Stack = createNativeStackNavigator<RootStackParamList>();

export const RootNavigator: React.FC = () => {
  const { settings } = useAppState();
  const palette = getTheme(settings.theme);

  const navTheme =
    settings.theme === 'light'
      ? {
          ...DefaultTheme,
          colors: {
            ...DefaultTheme.colors,
            background: palette.surface,
            card: palette.surface,
            text: palette.onSurface,
            border: palette.hairline,
            primary: palette.primary,
          },
        }
      : {
          ...DarkTheme,
          colors: {
            ...DarkTheme.colors,
            background: palette.surface,
            card: palette.surface,
            text: palette.onSurface,
            border: palette.hairline,
            primary: palette.primary,
          },
        };

  return (
    <NavigationContainer theme={navTheme}>
      <Stack.Navigator
        initialRouteName="Camera"
        screenOptions={{
          headerShown: false,
          animation: 'fade_from_bottom',
        }}
      >
        <Stack.Screen name="Camera" component={CameraScreen} />
        <Stack.Screen name="Settings" component={SettingsScreen} />
        <Stack.Screen name="TempCacheGrid" component={TempCacheGridScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
};
