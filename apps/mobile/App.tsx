import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { Approval, Bot } from '@fauve/shared';
import { decideApproval, loadApprovals } from './src/approvals';
import { GatewayHttpError } from './src/gateway-json';
import { GolemAvatar } from './src/golem-avatar';
import { loadBots, visibleBots } from './src/load-bots';
import { claimLocalCommands } from './src/local-commands';
import { redeemPairing } from './src/pairing';

const defaultGatewayUrl = 'http://127.0.0.1:4937';

export default function App() {
  const [url, setUrl] = useState(defaultGatewayUrl);
  const [summaryHeight, setSummaryHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const [pairingCode, setPairingCode] = useState('');
  const [deviceToken, setDeviceToken] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [bots, setBots] = useState<Bot[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function refresh(nextUrl = url): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      setBots(await loadBots(nextUrl, fetch, deviceToken || undefined));
      if (deviceToken.length > 0) {
        setApprovals(await loadApprovals(nextUrl, deviceToken));
      }
    } catch (caught) {
      setBots([]);
      setError(caught instanceof Error ? caught.message : 'Gateway unavailable');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh(defaultGatewayUrl);
  }, []);

  useEffect(() => {
    if (deviceToken.length === 0) {
      return;
    }
    let active = true;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void loadApprovals(url, deviceToken).then(
          (list) => {
            if (active) setApprovals(list);
          },
          () => undefined,
        );
      }
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [url, deviceToken]);

  async function pair(): Promise<void> {
    setError(null);
    setNotice(null);
    try {
      const session = await redeemPairing(url, pairingCode);
      setDeviceToken(session.token);
      setDeviceId(session.device.id);
      setNotice(`Paired ${session.device.name}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gateway unavailable');
    }
  }

  async function decide(decision: 'approve_once' | 'deny' | 'always_allow'): Promise<void> {
    const approval = approvals[0];
    if (!approval || deviceToken.length === 0 || deciding) {
      return;
    }
    setDeciding(true);
    setError(null);
    try {
      await decideApproval(url, deviceToken, approval.id, decision);
      setApprovals(await loadApprovals(url, deviceToken));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gateway unavailable');
      if (caught instanceof GatewayHttpError && (caught.status === 409 || caught.status === 404)) {
        setApprovals((current) => current.filter((item) => item.id !== approval.id));
        void loadApprovals(url, deviceToken).then(setApprovals, () => undefined);
      }
    } finally {
      setDeciding(false);
    }
  }

  async function claim(): Promise<void> {
    if (deviceToken.length === 0 || deviceId.length === 0) {
      setError('Pair this phone first');
      return;
    }
    setError(null);
    try {
      const claimed = await claimLocalCommands(url, deviceToken, deviceId);
      setNotice(`Claimed ${claimed} local command${claimed === 1 ? '' : 's'}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Gateway unavailable');
    }
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.title}>Fauve</Text>
      <Text style={styles.label}>
        Approvals and messages only. Computer use stays on a Mac or Linux.
      </Text>
      <Text style={styles.label}>Gateway URL</Text>
      <TextInput
        accessibilityLabel="Gateway URL"
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={setUrl}
        style={styles.input}
        value={url}
      />
      <Text style={styles.label}>Pairing code</Text>
      <TextInput
        accessibilityLabel="Pairing code"
        autoCapitalize="characters"
        autoCorrect={false}
        onChangeText={setPairingCode}
        style={styles.input}
        value={pairingCode}
      />
      <Pressable accessibilityRole="button" onPress={() => void pair()} style={styles.button}>
        <Text style={styles.buttonText}>Redeem pairing</Text>
      </Pressable>
      <Text style={styles.label}>Device token</Text>
      <TextInput
        accessibilityLabel="Device token"
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={setDeviceToken}
        style={styles.input}
        value={deviceToken}
      />
      <Pressable accessibilityRole="button" onPress={() => void refresh()} style={styles.button}>
        <Text style={styles.buttonText}>Refresh agents</Text>
      </Pressable>
      {loading ? <ActivityIndicator color="#ff5a55" /> : null}
      {error !== null ? <Text style={styles.error}>{error}</Text> : null}
      {notice !== null ? <Text style={styles.notice}>{notice}</Text> : null}
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: showAll }}
        onPress={() => setShowAll(!showAll)}
        style={styles.button}
      >
        <Text style={styles.buttonText}>
          {showAll ? 'Hide automatic specialists' : 'Show all agents'}
        </Text>
      </Pressable>
      {visibleBots(bots, showAll).map((item) => (
        <View key={item.id} style={styles.botRow}>
          <GolemAvatar botId={item.id} appearance={item.appearance} />
          <Text style={styles.bot}>{item.name}</Text>
        </View>
      ))}
      <Text style={styles.label}>Pending approvals</Text>
      {approvals[0] ? (
        <>
          <ScrollView
            key={approvals[0].id}
            style={styles.summary}
            nestedScrollEnabled
            persistentScrollbar
            onLayout={(event) => setSummaryHeight(event.nativeEvent.layout.height)}
            onContentSizeChange={(_width, height) => setContentHeight(height)}
          >
            <Text style={styles.bot}>{approvals[0].argsSummary}</Text>
          </ScrollView>
          {}
          {contentHeight > summaryHeight + 1 ? (
            <Text style={styles.notice}>More below: scroll the request to read it all.</Text>
          ) : null}
        </>
      ) : (
        <Text style={styles.bot}>No pending approvals</Text>
      )}
      <Pressable
        accessibilityRole="button"
        disabled={deciding || approvals.length === 0}
        onPress={() => void decide('approve_once')}
        style={styles.button}
      >
        <Text style={styles.buttonText}>Approve once</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={deciding || approvals.length === 0}
        onPress={() => void decide('deny')}
        style={styles.button}
      >
        <Text style={styles.buttonText}>Deny</Text>
      </Pressable>
      {approvals[0]?.action !== 'bot_delete' &&
      approvals[0]?.action !== 'channel_delete' &&
      approvals[0]?.action !== 'medic_admin' &&
      approvals[0]?.action !== 'agenda_invite' &&
      approvals[0]?.action !== 'plugin_proposal' &&
      approvals[0]?.action !== 'app_settings' &&
      approvals[0]?.action !== 'agent_browser_reclaim' &&
      approvals[0]?.action !== 'board_coder' ? (
        <Pressable
          accessibilityRole="button"
          disabled={deciding || approvals.length === 0}
          onPress={() => void decide('always_allow')}
          style={styles.button}
        >
          <Text style={styles.buttonText}>Always allow</Text>
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" onPress={() => void claim()} style={styles.button}>
        <Text style={styles.buttonText}>Claim local commands</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#12080d',
  },
  content: {
    padding: 24,
    paddingTop: 64,
    paddingBottom: 56,
    gap: 12,
  },
  title: {
    color: '#f6ece8',
    fontSize: 28,
    fontWeight: '700',
  },
  label: {
    color: '#b9a39c',
  },
  input: {
    color: '#f6ece8',
    borderColor: '#4a2a32',
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
  },
  button: {
    backgroundColor: '#ff5a55',
    borderRadius: 8,
    padding: 12,
  },
  buttonText: {
    color: '#1a0b10',
    fontWeight: '700',
  },
  error: {
    color: '#ffb4a8',
  },
  notice: {
    color: '#d7f5c8',
  },
  botRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  bot: {
    color: '#f6ece8',
    fontSize: 18,
  },
  summary: {
    maxHeight: 240,
  },
});
