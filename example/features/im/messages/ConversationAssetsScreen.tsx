import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Linking, Pressable, View } from 'react-native'
import { formatFileSize } from '@kesha-antonov/react-native-chat'
import { Href, useRouter } from 'expo-router'
import { useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { HeaderAction, ProductHint } from '../groups/group-ui'
import type { MessageKey } from '../i18n'
import { useT } from '../i18n'
import { ProductError } from '../shared/product-error'
import { showProductToast } from '../shared/ProductToast'
import { useTask } from '../shared/useTask'
import { ProductSegment, ProductSheet } from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductListRow } from '../ui/ProductListRow'
import { ProductEmpty, ProductPage } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'
import { safeExternalHttpURL, type ConversationAsset, type ConversationAssetKind } from './assets'
import { createConversationAssetsPager } from './assets-service'
import { isUserCancel, openChatFile } from './chat-file'
import { ProtectedImagePreview, ProtectedThumbnail } from './ProtectedMedia'

const tabs: { id: ConversationAssetKind, labelKey: MessageKey, emptyKey: MessageKey }[] = [
  { id: 'image', labelKey: 'assets.tabImages', emptyKey: 'assets.images' },
  { id: 'file', labelKey: 'assets.tabFiles', emptyKey: 'assets.files' },
  { id: 'link', labelKey: 'assets.tabLinks', emptyKey: 'assets.links' },
]

/** Pages of history read in one go while they hold nothing to list. */
const AUTO_PAGES = 5

export default function ConversationAssetsScreen ({ id }: { id: string }) {
  const { session } = useOpenIM('session')
  if (!session)
    return <LoginScreen />
  return <Assets key={`${session.userID}:${session.imToken}:${id}`} id={id} />
}

function Assets ({ id }: { id: string }) {
  const tr = useT()
  const state = useOpenIM('config', 'conversations', 'session')
  const conversation = state.conversations.find(item => item.conversationID === id)
  const t = useProductTheme()
  const router = useRouter()
  const task = useTask()
  const { run } = task
  const alive = useRef(false)
  const loading = useRef(false)
  const [items, setItems] = useState<ConversationAsset[]>([])
  const [tab, setTab] = useState<ConversationAssetKind>('image')
  // The tab shown, for the pages read on while it shows nothing (`loadNext`).
  const shownTab = useRef(tab)
  const [hasMore, setHasMore] = useState(true)
  // Whether the first page has come. Until then the page shows only its floating spinner: 加载中…
  // above an empty list was pushed down some 220px when the first photos came (2026-12-15).
  const [readOnce, setReadOnce] = useState(false)
  // Reads finished: each gives the page a new `onEndReached`, which looks again whether it is
  // filled. A read that found nothing for the tab shown changes nothing else.
  const [reads, setReads] = useState(0)
  const [preview, setPreview] = useState<EncryptedAttachmentDescriptor>()
  const closePreview = useCallback(() => setPreview(undefined), [])
  const [selected, setSelected] = useState<ConversationAsset>()
  const pager = useMemo(
    () =>
      state.session
        ? createConversationAssetsPager(state.session, state.config.chat, () => alive.current)
        : undefined,
    [state.session, state.config.chat]
  )

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const loadNext = useCallback(() => {
    if (!conversation || !pager || loading.current)
      return
    loading.current = true
    void run(async current => {
      // A page of history may hold nothing to list: read on, a few pages at most, rather than stop
      // on an empty page with only 加载更早内容 (2026-12-12). Nothing for the tab shown is nothing
      // too: a page with a link stopped it, and 图片 said there were no photos.
      for (let page = 0; page < AUTO_PAGES; page++) {
        const result = await pager.loadNext(id)
        if (!current() || !alive.current)
          return
        setItems(previous => {
          const byID = new Map(previous.map(item => [item.id, item]))
          result.assets.forEach(item => byID.set(item.id, item))
          return [...byID.values()].sort((left, right) => right.sendTime - left.sendTime)
        })
        setHasMore(!result.done)
        setReadOnce(true)
        if (result.done || result.assets.some(item => item.kind === shownTab.current))
          return
      }
    }).finally(() => {
      loading.current = false
      if (alive.current)
        setReads(value => value + 1)
    })
  }, [conversation, pager, run, id])

  useEffect(() => {
    if (conversation)
      loadNext()
  }, [conversation, loadNext])

  const visible = items.filter(item => item.kind === tab)
  // More is read as the page nears its end, or while it does not fill the screen: no 加载更早内容
  // button (2026-12-15).
  const more = conversation && readOnce && hasMore && !task.error
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `reads`: a new callback after each read
  const readMore = useCallback(() => loadNext(), [loadNext, reads])
  const jumpToMessage = (messageID: string) => {
    router.dismissTo({ pathname: '/chats/[id]', params: { id, messageID } } as Href)
  }

  return (
    <ProductPage
      title={tr('chatInfo.media')}
      white
      {...task}
      // The first read only: the next ones show at the end of the list, where they come.
      spinning={task.busy && !readOnce}
      onEndReached={more ? readMore : undefined}
      backHref='/chats'
      headerContent={
        <ProductSegment
          options={tabs.map(item => ({ value: item.id, label: tr(item.labelKey) }))}
          value={tab}
          onChange={value => {
            shownTab.current = value as ConversationAssetKind
            setTab(value as ConversationAssetKind)
          }}
        />
      }
    >
      {!conversation ? (
        <ProductHint>{tr('assets.chatMissing')}</ProductHint>
      ) : (
        <>
          {visible.length === 0 && !hasMore && !task.error && (
            <ProductEmpty title={tr('assets.empty', { kind: tr(tabs.find(item => item.id === tab)?.emptyKey ?? 'assets.images') })} />
          )}
          {tab === 'image' ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2, padding: 2 }}>
              {visible.map(asset => (
                <Pressable
                  key={asset.id}
                  accessibilityRole='button'
                  accessibilityLabel={tr('assets.imageActions')}
                  onPress={() => setSelected(asset)}
                  style={{ width: '32.9%', aspectRatio: 1, backgroundColor: t.surface2 }}
                >
                  {asset.media && <ProtectedThumbnail media={asset.media} />}
                </Pressable>
              ))}
            </View>
          ) : (
            visible.map((asset, index) => (
              <ProductListRow
                small
                titleWeight={tab === 'link' ? '500' : '600'}
                last={index === visible.length - 1}
                key={asset.id}
                title={asset.title || tr(asset.kind === 'file' ? 'file.defaultName' : 'assets.image')}
                subtitle={`${asset.size ? `${formatFileSize(asset.size)} · ` : ''}${asset.senderName ? `${asset.senderName} · ` : ''}${asset.sendTime ? new Date(asset.sendTime).toLocaleDateString(tr.locale) : ''}`}
                leading={
                  <View
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 14,
                      backgroundColor: t.surface2,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <ProductIcon name={tab === 'file' ? 'file' : 'search'} color={t.text2} />
                  </View>
                }
                onPress={() => setSelected(asset)}
              />
            ))
          )}
          {!!task.error && (
            <HeaderAction title={tr('assets.retry')} disabled={task.busy || !hasMore} onPress={loadNext} />
          )}
          {/* Up while there is more, between reads too: the list does not move when it goes. */}
          {more && <ActivityIndicator accessibilityLabel={tr('assets.loading')} color={t.text2} style={{ padding: 16 }} />}
          {!hasMore && items.length > 0 && <ProductHint>{tr('assets.allLoaded')}</ProductHint>}
        </>
      )}
      {selected && (
        <ProductSheet
          error={task.error}
          busy={task.busy}
          onClose={() => setSelected(undefined)}
          items={[
            {
              title:
                selected.kind === 'image'
                  ? tr('assets.previewImage')
                  : selected.kind === 'file'
                    ? tr('assets.openFile')
                    : tr('assets.openLink'),
              onPress: () => {
                if (task.busy)
                  return
                if (selected.kind === 'image') {
                  setPreview(selected.media)
                  setSelected(undefined)
                  return
                }
                // A file is encrypted: decrypted here and opened as one in the chat is, once this
                // menu has closed, as the chat's own menu does. iOS shows the file (Quick Look, the
                // share sheet) over the menu, and closing the menu after would close it as well.
                if (selected.kind === 'file' && selected.media) {
                  const media = selected.media
                  setSelected(undefined)
                  openChatFile(media).then(done => {
                    if (done === 'revealed')
                      showProductToast(tr('file.revealed'))
                  }, error => {
                    if (!isUserCancel(error))
                      showProductToast(tr('file.openFailed'))
                  })
                  return
                }
                const url = safeExternalHttpURL(selected.uri)
                void run(async current => {
                  if (url)
                    await Linking.openURL(url)
                  else
                    throw new ProductError(selected.kind === 'file' ? 'file.openFailed' : 'assets.linkUnavailable')
                  if (current())
                    setSelected(undefined)
                })
              },
            },
            {
              title: tr('assets.viewMessage'),
              onPress: () => {
                if (!task.busy) {
                  jumpToMessage(selected.messageID)
                  setSelected(undefined)
                }
              },
            },
          ]}
        >
        </ProductSheet>
      )}
      {preview && <ProtectedImagePreview media={preview} onClose={closePreview} />}
    </ProductPage>
  )
}
