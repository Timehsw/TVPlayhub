import React from 'react'
import { Tag } from 'antd'
import { statusMeta } from '../utils/siteStatus'

export default function SiteStatusTag({ status, style }) {
  const meta = statusMeta(status)
  return (
    <Tag color={meta.color} style={{ marginInlineEnd: 0, whiteSpace: 'nowrap', ...style }}>
      {meta.label}
    </Tag>
  )
}
