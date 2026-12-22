import React, { useState } from 'react'
import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useT } from '../i18n'
import { useProductLayout } from '../ui/preferences'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductDarkModal } from '../ui/ProductModal'

/** `children`: what shows in place of an image at `uri` (the web build's protected media frame). */
/** `loading`: `uri` is a stand-in (the thumbnail) while the full image is still coming. */
export function ProductImagePreview ({ uri, children, loading = false, onClose }: { uri?: string, children?: React.ReactNode, loading?: boolean, onClose: () => void }) {
  const tr = useT()
  const { desktop } = useProductLayout()
  const [failed, setFailed] = useState<string>()
  if (!uri && !children && !loading)
    return null
  return (
    <ProductDarkModal onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <Pressable
          onPress={onClose}
          style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
          accessibilityRole='button'
          accessibilityLabel={tr('imagePreview.closeBackdrop')}
        >
          {children ?? (!uri ? null : failed === uri ? (
            <Text style={{ color: '#fff', padding: 24 }}>{tr('imagePreview.failed')}</Text>
          ) : (
            <Image
              source={{ uri }}
              onError={() => setFailed(uri)}
              resizeMode='contain'
              style={{
                width: desktop ? '80%' : '100%',
                maxWidth: desktop ? 760 : undefined,
                height: desktop ? '72%' : '62%',
                borderRadius: desktop ? 14 : 0,
              }}
            />
          ))}
          {loading && !children && (
            <View pointerEvents='none' style={{ position: 'absolute', width: 56, height: 56, borderRadius: 28, backgroundColor: '#0008', alignItems: 'center', justifyContent: 'center' }}>
              <ActivityIndicator color='#fff' size='large' />
            </View>
          )}
        </Pressable>
        <CloseButton desktop={desktop} label={tr('imagePreview.close')} onPress={onClose} />
      </View>
    </ProductDarkModal>
  )
}

/** Inside the modal, so it reads the modal's own insets: the chat it opened from has no top inset. */
function CloseButton ({ desktop, label, onPress }: { desktop: boolean, label: string, onPress: () => void }) {
  const insets = useSafeAreaInsets()
  return (
    <View style={{ position: 'absolute', top: (desktop ? 0 : insets.top) + 4, right: 8 }}>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={label}
        onPress={onPress}
        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
      >
        <ProductIcon name='close' color='#fff' size={24} />
      </Pressable>
    </View>
  )
}
