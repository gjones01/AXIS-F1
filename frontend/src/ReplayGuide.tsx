import { useEffect, useId, useRef, useState } from 'react'
import { CircleHelp, X } from 'lucide-react'
import follow from './replay-guide/follow-guide.jpg'
import ghosts from './replay-guide/spacetime-guide.jpg'
import lens from './replay-guide/lens-guide.jpg'
import './replay-guide.css'

const preference = 'axis.replayGuide.hidden'
let prompted = false

function hiddenByUser() {
  try { return localStorage.getItem(preference) === '1' }
  catch { return false }
}

export default function ReplayGuide({ exploring }: { exploring: boolean }) {
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [hidden, setHidden] = useState(hiddenByUser)

  function show() {
    prompted = true
    dialog.current?.showModal()
  }

  useEffect(() => {
    // A comparison can load well below the fold. Wait for the actual viewer,
    // and never interrupt someone who has already begun exploring.
    if (exploring) prompted = true
    const stage = trigger.current?.closest('.circuit-view')
    if (!stage || prompted || hidden || !window.IntersectionObserver) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio < .7 || prompted) return
      observer.disconnect()
      show()
    }, { threshold: .7 })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [exploring, hidden])

  function remember(checked: boolean) {
    setHidden(checked)
    try {
      if (checked) localStorage.setItem(preference, '1')
      else localStorage.removeItem(preference)
    } catch { /* The in-memory preference still applies during this visit. */ }
  }

  return <>
    <button type="button" className="replay-help" ref={trigger} aria-haspopup="dialog"
      aria-label="Open replay guide" title="Replay guide" onClick={show}><CircleHelp size={15}/></button>
    <dialog className="replay-guide" ref={dialog} aria-labelledby={title}
      onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close() }}>
      <div className="guide-body">
        <div className="guide-heading">
          <h2 id={title}>3D replay guide</h2>
          <button type="button" aria-label="Close replay guide" onClick={() => dialog.current?.close()}><X size={17}/></button>
        </div>
        <div className="guide-step">
          <img className="guide-follow" src={follow} alt="" loading="lazy"/>
          <div><h3>Follow a driver</h3>
            <p>Select a driver’s initials and press <strong>Play</strong>. Set the speed or scrub a chart to jump through the lap. <strong>Overview</strong> resets the camera.</p>
          </div>
        </div>
        <div className="guide-step">
          <img src={ghosts} alt="" loading="lazy"/>
          <div><h3>Open Spacetime</h3>
            <p>Ghosts show each car’s position at equal time intervals. Closer spacing means lower speed. Drag to rotate. Scroll or pinch to zoom.</p>
          </div>
        </div>
        <div className="guide-step">
          <img src={lens} alt="" loading="lazy"/>
          <div><h3>Inspect a corner</h3>
            <p>Select a ghost. The <strong>Time lens</strong> shows two seconds before and after. Choose <strong>Speed</strong> or <strong>Braking</strong> from the menu, then <strong>Play from here</strong>.</p>
          </div>
        </div>
        <div className="guide-actions">
          <label><input type="checkbox" checked={hidden} onChange={e => remember(e.target.checked)}/> Don’t show again</label>
          <button type="button" onClick={() => dialog.current?.close()}>Got it</button>
        </div>
      </div>
    </dialog>
  </>
}
