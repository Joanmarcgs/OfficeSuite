import { useState } from 'react'
import { PAGE_SIZES, type PageSettings, type PageSizeName } from '../lib/pageSettings'
import './PageSetup.css'

interface PageSetupProps {
  settings: PageSettings
  onChange: (settings: PageSettings) => void
}

export default function PageSetup({ settings, onChange }: PageSetupProps) {
  const [open, setOpen] = useState(false)

  return (
    <div className="page-setup">
      <button type="button" className="toolbar-btn" onClick={() => setOpen((v) => !v)} title="Page setup">
        Page ⚙
      </button>
      {open && (
        <div className="page-setup-popover">
          <label>
            Size
            <select
              value={settings.pageSize}
              onChange={(e) => onChange({ ...settings, pageSize: e.target.value as PageSizeName })}
            >
              {Object.keys(PAGE_SIZES).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Orientation
            <select
              value={settings.orientation}
              onChange={(e) =>
                onChange({ ...settings, orientation: e.target.value as PageSettings['orientation'] })
              }
            >
              <option value="portrait">Portrait</option>
              <option value="landscape">Landscape</option>
            </select>
          </label>
        </div>
      )}
    </div>
  )
}
