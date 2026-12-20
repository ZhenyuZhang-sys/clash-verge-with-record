import dayjs from 'dayjs'
import { useEffect, useEffectEvent, useMemo } from 'react'

import { useProxiesData } from '@/providers/app-data-context'

import { subscribeConnectionFrames } from './use-connection-data'
import { useLocalStorage } from './use-local-storage'

const nonProxyTypes = new Set([
  'Direct',
  'Reject',
  'RejectDrop',
  'Pass',
  'PassRule',
  'Compatible',
  'Dns',
  'DNS',
])

const emptyUsage = { month: '', resetDay: 1, upload: 0, download: 0 }

const trafficCycle = (now: dayjs.Dayjs, resetDay = 1) => {
  const first = now.startOf('month')
  const resetIn = (month: dayjs.Dayjs) =>
    month.date(Math.min(resetDay, month.daysInMonth()))
  const reset = resetIn(first)
  const start = now.isBefore(reset)
    ? resetIn(first.subtract(1, 'month'))
    : reset
  const next = now.isBefore(reset) ? reset : resetIn(first.add(1, 'month'))
  return { start, next, month: start.format('YYYY-MM') }
}

export const useProxyTrafficEnabled = () =>
  useLocalStorage('proxy-traffic-enabled', false)

const useStoredUsage = () => useLocalStorage('proxy-traffic-month', emptyUsage)

export const useProxyTraffic = () => {
  const [usage, setUsage] = useStoredUsage()
  const resetDay = usage.resetDay ?? 1
  const cycle = trafficCycle(dayjs(), resetDay)
  const { upload, download } = usage.month === cycle.month ? usage : emptyUsage

  const setResetDay = (day: number) => {
    const now = dayjs()
    setUsage((current) => {
      const active = current.month === trafficCycle(now, current.resetDay).month
      return {
        ...(active ? current : emptyUsage),
        resetDay: day,
        month: trafficCycle(now, day).month,
      }
    })
  }

  return {
    upload,
    download,
    resetDay,
    nextReset: cycle.next.format('YYYY-MM-DD'),
    setResetDay,
  }
}

export const ProxyTrafficMonitor = () => {
  const [enabled] = useProxyTrafficEnabled()
  const [usage, setUsage] = useStoredUsage()
  const { proxyView } = useProxiesData(enabled)
  const proxyNames = useMemo(() => {
    const names = new Set<string>()
    if (enabled && proxyView) {
      for (const node of Object.values(proxyView.records)) {
        if (!nonProxyTypes.has(node.type)) names.add(node.name)
      }
    }
    return names
  }, [enabled, proxyView])
  const getSettings = useEffectEvent(() => ({
    names: proxyNames,
    resetDay: usage.resetDay ?? 1,
  }))

  useEffect(() => {
    if (!enabled) return

    let since = Date.now()
    let previous = new Map<string, { upload: number; download: number }>()
    return subscribeConnectionFrames(({ connections }) => {
      const now = dayjs()
      const { names, resetDay } = getSettings()
      const { start, month } = trafficCycle(now, resetDay)
      if (since < start.valueOf()) {
        previous.clear()
        since = start.valueOf()
      }
      const next = new Map<string, { upload: number; download: number }>()
      let upload = 0
      let download = 0

      for (const conn of connections ?? []) {
        // Mihomo lists the outbound first, followed by its selector groups.
        if (!names.has(conn.chains?.[0])) continue
        const last = previous.get(conn.id)
        next.set(conn.id, { upload: conn.upload, download: conn.download })
        if (!last && Date.parse(conn.start) < since) continue
        upload += Math.max(0, conn.upload - (last?.upload ?? 0))
        download += Math.max(0, conn.download - (last?.download ?? 0))
      }
      previous = next
      since = now.valueOf()

      setUsage((current) => {
        const base = current.month === month ? current : emptyUsage
        return {
          month,
          resetDay,
          upload: base.upload + upload,
          download: base.download + download,
        }
      })
    })
  }, [enabled, setUsage])

  return null
}
