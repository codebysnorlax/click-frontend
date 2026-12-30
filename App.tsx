import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { DissolveProvider } from 'dissolve-ui';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppStateProvider, useAppState } from './src/context/AppStateContext';
import { RootNavigator } from './src/navigation/RootNavigator';

const AppShell: React.FC = () => {
  const { settings } = useAppState();

  return (
    <>
      <StatusBar style={settings.theme === 'light' ? 'dark' : 'light'} />
      <RootNavigator />
    </>
  );
};

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <DissolveProvider>
        <SafeAreaProvider>
          <AppStateProvider>
            <AppShell />
          </AppStateProvider>
        </SafeAreaProvider>
      </DissolveProvider>
    </GestureHandlerRootView>
  );
}
