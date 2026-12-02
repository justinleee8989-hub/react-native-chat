import { useEffect, useState, type ComponentType } from 'react'
import { AppState, Button, StyleSheet, Text, View, type NativeSyntheticEvent, type ViewProps } from 'react-native'
import { registerRootComponent, requireNativeView } from 'expo'
import { randomUUID } from 'expo-crypto'
import { File, Paths } from 'expo-file-system'
import { hideAsync } from 'expo-splash-screen'

import { createNativeMediaReadLease, type NativeMediaRequest } from '../../features/im/infrastructure/e2ee/native-media-lease'
import { prepareMedia } from './fixture'

type Handle = { respond: (lease: string, request: string, bytes: string | null) => Promise<void>, close: () => Promise<void> }
interface Props extends ViewProps {
  ref: React.Ref<Handle>
  source: { lease: string, size: number, mime: string }
  onRead: (event: NativeSyntheticEvent<NativeMediaRequest>) => void
  onCancel: (event: NativeSyntheticEvent<Pick<NativeMediaRequest, 'lease' | 'request'>>) => void
  onFailure: () => void
}
const Player = requireNativeView('XimProtectedMedia') as ComponentType<Props>
const report = new File(Paths.document, 'e2ee-native-media-report.json')
interface Binding { props: Props, close: () => void, corrupt: () => void }

function MediaQA () {
  const [run, setRun] = useState({ id: 0, corrupt: false })
  const [binding, setBinding] = useState<Binding>()
  const [status, setStatus] = useState('Preparing synthetic encrypted audio')
  useEffect(() => {
    void hideAsync()
    let alive = true
    let handle: Handle | undefined
    let fixture: Awaited<ReturnType<typeof prepareMedia>> | undefined
    let reader: ReturnType<typeof createNativeMediaReadLease> | undefined
    const events: { event: string, start?: number, length?: number }[] = []
    const save = (event: string, range?: { start: number, length: number }) => {
      events.push({ event, ...range })
      const record = JSON.stringify({ schema: 1, synthetic: true, run: fixture?.run, events: events.slice(-512) })
      report.write(record)
      if (fixture)
        new File(Paths.document, 'native-media-qa', fixture.run, 'report.json').write(record)
    }
    const close = () => {
      alive = false
      reader?.close()
      fixture?.close()
      void handle?.close().catch(() => {})
    }
    const fail = () => {
      if (!alive)
        return
      save('failed')
      close()
      setStatus('Native reader rejected playback')
      setBinding(undefined)
    }
    const current = () => alive && AppState.currentState === 'active'
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active' && alive) {
        save('background-close')
        close()
        setBinding(undefined)
        setStatus('Closed in background')
      }
    })
    void prepareMedia(stage => {
      if (alive)
        save('fixture-' + stage)
    }).then(value => {
      if (!alive) {
        value.close()
        return
      }
      fixture = value
      if (run.corrupt) {
        value.corruptNextRead()
        save('corrupt-initial-range')
      }
      const lease = randomUUID().replace(/-/g, '')
      reader = createNativeMediaReadLease({ lease, media: value.media, current, read: value.read, failed: fail,
        respond: async (token, request, bytes) => {
          if (!current() || !handle)
            return
          await handle.respond(token, request, bytes)
          if (current())
            save(bytes === null ? 'rejected-range' : 'authenticated-range')
        },
      })
      setBinding({ props: {
        source: { lease, size: value.media.size, mime: value.media.mime },
        ref: instance => {
          handle = instance ?? undefined
        },
        onRead: event => {
          save('read', { start: event.nativeEvent.start, length: event.nativeEvent.length })
          void reader?.receive(event.nativeEvent)
        },
        onCancel: event => {
          save('cancel'); reader?.cancel(event.nativeEvent)
        },
        onFailure: fail,
      },
      close: () => {
        save('explicit-close'); close(); setBinding(undefined); setStatus('Closed')
      },
      corrupt: () => {
        save('corrupt-next-range'); fixture?.corruptNextRead(); setStatus('Next range must fail authentication')
      },
      })
      save('ready')
      setStatus('Use native controls to play and seek the 60-second test tone')
    }).catch((error: unknown) => {
      if (!alive)
        return
      const values = error && typeof error === 'object' ? error as Record<string, unknown> : {}
      for (const field of ['name', 'code', 'tag']) {
        const value = values[field]
        if (typeof value === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(value))
          save('fixture-error-' + field + '-' + value)
      }
      fail()
    })
    return () => {
      subscription.remove(); close()
    }
  }, [run])
  return <View style={styles.root}>
    <Text selectable>{status}</Text>
    <Button title='Start with corrupted ciphertext' onPress={() => {
      setBinding(undefined); setStatus('Preparing synthetic encrypted audio'); setRun(previous => ({ id: previous.id + 1, corrupt: true }))
    }}
    />
    {binding && <>
      <Player {...binding.props} style={styles.player} />
      <Button title='Reject next range' onPress={binding.corrupt} />
      <Button title='Close protected player' onPress={binding.close} />
    </>}
  </View>
}
const styles = StyleSheet.create({ root: { flex: 1, padding: 24, paddingTop: 80, gap: 24 }, player: { height: 240, width: '100%' } })
registerRootComponent(MediaQA)
