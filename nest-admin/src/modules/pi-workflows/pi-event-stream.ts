import { Observable } from 'rxjs'

interface StreamEvent {
  id: number
  type: string
  payload: Record<string, unknown>
  createdAt?: Date | string
}

export function piEventStream(
  read: (after: string) => Promise<StreamEvent[]>,
  terminal: () => Promise<boolean>,
  initialCursor: number,
) {
  return new Observable<{ id?: string, type: string, data: Record<string, unknown> }>((subscriber) => {
    let cursor = initialCursor
    let polling = false
    let closed = false
    const poll = async () => {
      if (closed || polling)
        return
      polling = true
      try {
        const events = await read(String(cursor))
        if (closed)
          return
        for (const event of events) {
          cursor = event.id
          // 实时帧必须带上入库时间：前端在流里拿到的事件与历史事件结构一致，
          // 否则新到的行没有 createdAt，时间列与工具耗时会一直显示为空。
          const createdAt = event.createdAt instanceof Date ? event.createdAt.toISOString() : event.createdAt
          subscriber.next({
            id: String(event.id),
            type: event.type,
            data: createdAt ? { ...event.payload, createdAt } : event.payload,
          })
        }
        if (events.length < 500 && await terminal()) {
          const remaining = await read(String(cursor))
          if (!remaining.length)
            subscriber.complete()
        }
      }
      catch (error) {
        subscriber.error(error)
      }
      finally {
        polling = false
      }
    }
    const timer = setInterval(() => void poll(), 1000)
    const heartbeat = setInterval(() => subscriber.next({ type: 'heartbeat', data: {} }), 5000)
    subscriber.next({ type: 'heartbeat', data: {} })
    void poll()
    return () => {
      closed = true
      clearInterval(timer)
      clearInterval(heartbeat)
    }
  })
}
