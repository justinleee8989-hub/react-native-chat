import React, { useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { useT } from '../i18n'
import { ProductButton } from './ProductControls'
import { ProductPressable as Pressable } from './ProductPressable'
import { ProductSheet } from './ProductSheet'
import { useProductTheme } from './theme'

const rowHeight = 40
const visibleRows = 5
const firstYear = 1900

/** Days in a month, 1-based month. */
export function daysIn (year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** A birthday is kept as UTC midnight, so it reads the same day in every time zone. */
export function birthdayParts (millis: number) {
  const date = new Date(millis)
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
}

export function birthdayMillis (year: number, month: number, day: number) {
  return Date.UTC(year, month - 1, Math.min(day, daysIn(year, month)))
}

function Column ({ values, selected, label, format, onSelect }: {
  values: number[]
  selected: number
  label: string
  format: (value: number) => string
  onSelect: (value: number) => void
}) {
  const t = useProductTheme()
  const index = Math.max(0, values.indexOf(selected))
  return (
    <ScrollView
      accessibilityLabel={label}
      style={{ flex: 1, height: rowHeight * visibleRows }}
      contentOffset={{ x: 0, y: Math.max(0, (index - 2) * rowHeight) }}
      showsVerticalScrollIndicator={false}
    >
      {values.map(value => {
        const on = value === selected
        return (
          <Pressable
            key={value}
            accessibilityRole='button'
            accessibilityLabel={format(value)}
            accessibilityState={{ selected: on }}
            onPress={() => onSelect(value)}
            style={{
              height: rowHeight,
              marginHorizontal: 4,
              borderRadius: 10,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: on ? t.accentWeak : 'transparent',
            }}
          >
            <Text style={{ fontSize: 17, color: on ? t.accent : t.text, fontWeight: on ? '600' : '400' }}>{format(value)}</Text>
          </Pressable>
        )
      })}
    </ScrollView>
  )
}

/**
 * Year, month and day columns in a sheet. Drawn in plain views rather than the system picker,
 * so it is the same on iOS, Android and the web.
 */
export function BirthdayPicker ({ value, onPick, onClear, onClose }: {
  /** Unix milliseconds at UTC midnight, 0 for none. */
  value: number
  onPick: (millis: number) => void
  onClear?: () => void
  onClose: () => void
}) {
  const tr = useT()
  const today = new Date()
  const thisYear = today.getUTCFullYear()
  const start = value ? birthdayParts(value) : { year: 2000, month: 1, day: 1 }
  const [year, setYear] = useState(start.year)
  const [month, setMonth] = useState(start.month)
  const [day, setDay] = useState(start.day)
  const years = Array.from({ length: thisYear - firstYear + 1 }, (_, i) => thisYear - i)
  const months = Array.from({ length: 12 }, (_, i) => i + 1)
  const days = Array.from({ length: daysIn(year, month) }, (_, i) => i + 1)
  const millis = birthdayMillis(year, month, day)
  const future = millis > today.getTime()
  return (
    <ProductSheet title={tr('profile.birthday')} onClose={onClose}>
      <View style={{ flexDirection: 'row' }}>
        <Column values={years} selected={year} label={tr('profile.year')} format={value => tr('profile.yearValue', { value })} onSelect={setYear} />
        <Column values={months} selected={month} label={tr('profile.month')} format={value => tr('profile.monthValue', { value })} onSelect={setMonth} />
        <Column values={days} selected={Math.min(day, days.length)} label={tr('profile.day')} format={value => tr('profile.dayValue', { value })} onSelect={setDay} />
      </View>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        {!!onClear && (
          <View style={{ flex: 1 }}>
            <ProductButton variant='gray' title={tr('profile.clearBirthday')} onPress={onClear} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <ProductButton title={tr('common.confirm')} disabled={future} onPress={() => onPick(millis)} />
        </View>
      </View>
    </ProductSheet>
  )
}
