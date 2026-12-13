import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { type Href, useRouter } from 'expo-router'
import { directory, contactDirectoryEvents } from '../application/directory'
import { useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import { mergeDirectory, type FriendRequest } from '../domain/directory'
import { useT } from '../i18n'
import { storage } from '../infrastructure/storage/storage'
import { showProductToast } from '../shared/ProductToast'
import { rememberedValue } from '../shared/remembered'
import { Action, LoadMore } from '../shared/shared'
import { useShownError } from '../shared/useConnectionNotice'
import { useDirectoryEvents } from '../shared/useDirectoryEvents'
import { useRememberedLoad } from '../shared/useRemembered'
import { useTask } from '../shared/useTask'
import { ProductAvatar, ProductListRow, ProductButton, ProductSegment } from '../ui/primitives'
import { ProductEmpty } from '../ui/ProductPage'
import { ProductSkeleton } from '../ui/ProductSkeleton'
import { useProductTheme } from '../ui/theme'
import { ContactIconButton, ContactLayout } from './ContactLayout'

// The first page of 收到的申请 shown last, so that the page opens again with it instead of its
// placeholders, which the requests replaced in the middle of the page sliding in. Saved on the
// device too: the SDK reads requests from the server only, and offline the page stayed on its
// placeholders for good (2026-12-12).
const remembered = rememberedValue<FriendRequest[]>({ name: 'friend-requests', storage })

export default function FriendRequestsScreen () {
  const { session } = useOpenIM('session')
  const account = session ? `${session.userID}:${session.imToken}` : ''
  return session ? <Requests key={account} account={account} /> : <LoginScreen />
}
function Requests ({ account }: { account: string }) {
  const tr = useT()
  const router = useRouter()
  const t = useProductTheme()
  const task = useTask()
  // What the page says of a failure (`ProductPage`): offline a load it made by itself is not said,
  // keeps its placeholders and runs again once the server answers; a reload the user asked for is.
  const shownError = useShownError(task.error, task.backgroundError || !task.hasSucceeded)
  const { run } = task
  const [received, setReceived] = useState(true)
  const [kept, setKept] = useState(() => remembered.get(account))
  const [requests, setRequests] = useState<FriendRequest[]>(kept ?? [])
  const [offset, setOffset] = useState(kept?.length ?? 0)
  const [more, setMore] = useState(kept?.length === 30)
  // Whether the server's page came: the saved one read after it does not replace it.
  const arrived = useRef(false)
  useRememberedLoad(remembered, account, page => {
    setKept(page)
    if (received && !arrived.current) {
      setRequests(page)
      setOffset(page.length)
      setMore(page.length === 30)
    }
  })
  const setNotice = showProductToast
  const refresh = useCallback(
    (quiet = false) =>
      run(async current => {
        const page = await directory.requests(received)
        if (current()) {
          arrived.current = true
          setRequests(page)
          setOffset(page.length)
          setMore(page.length === 30)
          if (received)
            remembered.set(account, page)
        }
      }, { quiet }),
    [received, run, account]
  )
  useDirectoryEvents(contactDirectoryEvents, refresh, task.busy)
  // The first load is quiet behind the page's placeholders; switching between 收到 and 发出 empties
  // the list, so that load shows the spinner.
  const loadedOnce = useRef(false)
  useEffect(() => {
    void refresh(!loadedOnce.current)
    loadedOnce.current = true
  }, [refresh])
  const respond = (id: string, accept: boolean) => {
    void run(async current => {
      await directory.respond(id, accept)
      const handled = (item: FriendRequest) => item.fromUserID === id ? { ...item, handleResult: accept ? 1 : -1 } : item
      remembered.set(account, (remembered.get(account) || []).map(handled))
      if (current()) {
        setRequests(items => items.map(handled))
        setNotice(accept ? tr('requests.accepted') : tr('requests.declined'))
      }
    })
  }
  return (
    <ContactLayout
      white
      title={tr('contacts.newFriends')}
      {...task}
      loading={!task.hasSucceeded && !(kept && received)}
      onReconnect={() => {
        void refresh(true)
      }}
      right={
        <ContactIconButton
          name='userPlus'
          label={tr('addFriend.title')}
          onPress={() => router.push('/chats/add-friend' as Href)}
        />
      }
      headerContent={
        <ProductSegment
          options={[
            { value: 'in', label: tr('requests.received') },
            { value: 'out', label: tr('requests.sent') },
          ]}
          value={received ? 'in' : 'out'}
          onChange={value => {
            if (!task.busy && (value === 'in') !== received) {
              setRequests([])
              setNotice('')
              setReceived(value === 'in')
            }
          }}
        />
      }
    >
      {requests.map((request, index) => {
        const id = received ? request.fromUserID : request.toUserID
        const name = (received ? request.fromNickname : request.toNickname) || id
        return (
          <ProductListRow
            trailingInteractive={received && request.handleResult === 0}
            small
            last={index === requests.length - 1}
            key={`${request.fromUserID}:${request.toUserID}`}
            title={name}
            subtitle={request.reqMsg || tr('requests.title')}
            leading={<ProductAvatar id={id} title={name} size={44} />}
            onPress={() => router.push(`/chats/people/${encodeURIComponent(id)}` as Href)}
            trailing={
              received && request.handleResult === 0 ? (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <ProductButton
                    compact
                    variant='gray'
                    title={tr('requests.decline')}
                    disabled={task.busy}
                    onPress={() => respond(id, false)}
                  />
                  <ProductButton
                    compact
                    title={tr('requests.accept')}
                    disabled={task.busy}
                    onPress={() => respond(id, true)}
                  />
                </View>
              ) : (
                <Text style={{ fontSize: 13, color: t.text3 }}>
                  {request.handleResult === 0
                    ? tr('requests.pending')
                    : request.handleResult === 1
                      ? tr('requests.approved')
                      : tr('requests.rejected')}
                </Text>
              )
            }
          />
        )
      })}
      {/* The segment above is there from the first frame; only the rows wait. */}
      {!task.hasSucceeded && !(kept && received) && !shownError && <ProductSkeleton kind='list' small />}
      {task.hasSucceeded && !requests.length && !task.busy && <ProductEmpty title={tr('requests.none')} />}
      {!!shownError && (
        <Action
          title={tr('common.reload')}
          disabled={task.busy}
          onPress={() => {
            void refresh()
          }}
        />
      )}
      {more && (
        <LoadMore
          title={tr('requests.loadMore')}
          disabled={task.busy}
          onPress={() => {
            void run(async current => {
              const page = await directory.requests(received, offset)
              if (current()) {
                setRequests(items =>
                  mergeDirectory(items, page, item => `${item.fromUserID}:${item.toUserID}`)
                )
                setOffset(offset + page.length)
                setMore(page.length === 30)
              }
            })
          }}
        />
      )}
    </ContactLayout>
  )
}
