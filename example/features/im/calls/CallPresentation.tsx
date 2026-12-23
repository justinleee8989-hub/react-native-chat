import React from 'react'
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg'
import { type MessageKey, useT } from '../i18n'
import { useProductLayout } from '../ui/preferences'
import { ProductAvatar } from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductOverlayBounds } from '../ui/ProductModal'

export function callConnectionLabel (state: string): MessageKey {
  switch (state) {
    case 'connected':
      return 'status.connected'
    case 'connecting':
      return 'call.connecting'
    case 'reconnecting':
    case 'signalReconnecting':
      return 'call.reconnecting'
    case 'disconnected':
      return 'call.disconnected'
    default:
      return 'call.preparing'
  }
}

export function CallControl ({
  label,
  icon,
  active,
  tone,
  disabled,
  onPress,
}: {
  label: string
  icon: React.ComponentProps<typeof ProductIcon>['name']
  active?: boolean
  tone?: 'red' | 'green'
  disabled?: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      onPress={onPress}
      style={{ alignItems: 'center', gap: 8, opacity: disabled ? 0.4 : 1 }}
    >
      <View
        style={{
          width: tone ? 72 : 62,
          height: tone ? 72 : 62,
          borderRadius: tone ? 36 : 31,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor:
            tone === 'red'
              ? '#F04452'
              : tone === 'green'
                ? '#2FB67C'
                : active
                  ? '#fff'
                  : 'rgba(255,255,255,.14)',
          transform: tone === 'red' ? [{ rotate: '135deg' }] : undefined,
        }}
      >
        <ProductIcon name={icon} size={tone ? 30 : 26} color={active && !tone ? '#111' : '#fff'} />
      </View>
      <Text style={{ color: 'rgba(255,255,255,.72)', fontSize: 12 }}>{label}</Text>
    </Pressable>
  )
}

const noop = () => {}

/**
 * The microphone, speaker and camera buttons: the call page's, and the same row drawn where the
 * call is handed over to it before its room has connected (`CallOverlay`).
 */
export function CallMediaRow ({
  microphone,
  speaker,
  camera,
  disabled,
  onMicrophone = noop,
  onSpeaker = noop,
  onCamera = noop,
}: {
  microphone?: boolean
  /** Unless switched off, the speaker is on. */
  speaker?: boolean
  camera?: boolean
  disabled?: boolean
  onMicrophone?: () => void
  onSpeaker?: () => void
  onCamera?: () => void
}) {
  const tr = useT()
  return (
    <View style={{ flexDirection: 'row', gap: 26, marginBottom: 34 }}>
      <CallControl
        label={microphone ? tr('call.microphone') : tr('call.muted')}
        icon={microphone ? 'mic' : 'micOff'}
        active={microphone}
        disabled={disabled}
        onPress={onMicrophone}
      />
      <CallControl
        label={Platform.OS === 'web' ? tr('call.sound') : tr('call.speaker')}
        icon='speaker'
        active={speaker !== false}
        disabled={disabled}
        onPress={onSpeaker}
      />
      <CallControl label={tr('call.camera')} icon='video' active={camera} disabled={disabled} onPress={onCamera} />
    </View>
  )
}
export function CallPresentation ({
  name,
  id,
  uri,
  group = false,
  status,
  error,
  children,
  media,
  stage,
  inset,
  cameras = false,
}: React.PropsWithChildren<{
  name: string
  id: string
  uri?: string
  group?: boolean
  status: string
  error?: string
  media?: React.ReactNode
  /** Video that fills the page, in place of the avatar. */
  stage?: React.ReactNode
  /** A small video in the corner, over the stage. */
  inset?: React.ReactNode
  /** The media shows cameras: they take the avatar's place, as the stage does. */
  cameras?: boolean
}>) {
  const { desktop } = useProductLayout()
  const { height } = useProductOverlayBounds()
  const insets = useSafeAreaInsets()
  const avatar = !stage && !cameras
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'transparent',
        padding: desktop ? 24 : 0,
      }}
    >
      <View
        testID='call-presentation'
        style={{
          width: desktop ? 360 : '100%',
          height: desktop ? Math.min(620, height - 48) : '100%',
          maxWidth: '100%',
          borderRadius: desktop ? 28 : 0,
          overflow: 'hidden',
          backgroundColor: '#0a0a0d',
          boxShadow: desktop ? '0 30px 80px rgba(0,0,0,.5)' : undefined,
        }}
      >
        {stage ? (
          <>
            <View style={StyleSheet.absoluteFill}>{stage}</View>
            {/* Shades the top and bottom so the name and the controls stay readable over the video. */}
            <Svg pointerEvents='none' width='100%' height='100%' style={StyleSheet.absoluteFill}>
              <Defs>
                <LinearGradient id='callShade' x1={0} y1={0} x2={0} y2={1}>
                  <Stop offset='0%' stopColor='#000' stopOpacity={0.55} />
                  <Stop offset='25%' stopColor='#000' stopOpacity={0} />
                  <Stop offset='60%' stopColor='#000' stopOpacity={0} />
                  <Stop offset='100%' stopColor='#000' stopOpacity={0.7} />
                </LinearGradient>
              </Defs>
              <Rect width='100%' height='100%' fill='url(#callShade)' />
            </Svg>
          </>
        ) : (
          <Svg pointerEvents='none' width='100%' height='100%' style={StyleSheet.absoluteFill}>
            <Defs>
              <RadialGradient
                id='callGradient'
                cx={0}
                cy={0}
                r={1}
                gradientUnits='objectBoundingBox'
                gradientTransform='matrix(1.2 0 0 0.8 0.5 0)'
              >
                <Stop offset='0%' stopColor='#2b3350' />
                <Stop offset='60%' stopColor='#12141c' />
                <Stop offset='100%' stopColor='#0a0a0d' />
              </RadialGradient>
            </Defs>
            <Rect width='100%' height='100%' fill='url(#callGradient)' />
          </Svg>
        )}
        {/* Only the name and the cameras scroll: the controls stay on the page however many
            cameras a group call shows. */}
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            alignItems: 'center',
            paddingTop: avatar ? (desktop ? 64 : insets.top + 72) : desktop ? 32 : insets.top + 24,
            paddingHorizontal: 24,
            paddingBottom: 24,
          }}
        >
          {avatar && (
            <View style={{ width: 112, height: 112 }}>
              <View
                pointerEvents='none'
                style={{
                  position: 'absolute',
                  inset: -14,
                  borderRadius: group ? 47.6 : 70,
                  borderWidth: 8,
                  borderColor: 'rgba(255,255,255,.04)',
                }}
              />
              <View
                pointerEvents='none'
                style={{
                  position: 'absolute',
                  inset: -6,
                  borderRadius: group ? 39.6 : 62,
                  borderWidth: 6,
                  borderColor: 'rgba(255,255,255,.08)',
                }}
              />
              <ProductAvatar group={group} id={id} title={name} uri={uri} size={112} />
            </View>
          )}
          <Text
            numberOfLines={2}
            style={{
              color: '#fff',
              fontSize: 28,
              lineHeight: 34,
              fontWeight: '700',
              marginTop: avatar ? 26 : 0,
              textAlign: 'center',
            }}
          >
            {name}
          </Text>
          <Text
            style={{
              color: 'rgba(255,255,255,.66)',
              fontSize: 16,
              fontVariant: ['tabular-nums'],
              marginTop: 8,
              textAlign: 'center',
            }}
          >
            {status}
          </Text>
          {!!error && (
            <Text
              accessibilityRole='alert'
              style={{ color: '#ff9ca5', marginTop: 12, textAlign: 'center' }}
            >
              {error}
            </Text>
          )}
          {media}
        </ScrollView>
        <View style={{ alignItems: 'center', paddingHorizontal: 24, paddingBottom: desktop ? 48 : insets.bottom + 48 }}>
          {children}
        </View>
        {inset && (
          <View
            style={{
              position: 'absolute',
              top: desktop ? 112 : insets.top + 112,
              right: 16,
              width: 104,
              height: 148,
              borderRadius: 14,
              overflow: 'hidden',
              backgroundColor: '#000',
            }}
          >
            {inset}
          </View>
        )}
      </View>
    </View>
  )
}
