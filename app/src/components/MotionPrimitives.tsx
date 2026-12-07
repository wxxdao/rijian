import { useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'

export const PAPER_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1]

export interface PageFadeProps {
  readonly viewKey: string
  readonly children: ReactNode
}

/** 极简整页同频 220ms 柔和淡入淡出（纯透明度过渡，不产生 transform 层叠上下文） */
export function PageFade({ viewKey, children }: PageFadeProps) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={viewKey}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.22, ease: PAPER_EASE }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  )
}

export interface SmoothCollapseProps {
  readonly show: boolean
  readonly children: ReactNode
}

/** 局部面板/候选预览自动高度平滑撑开与收起 */
export function SmoothCollapse({ show, children }: SmoothCollapseProps) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.25, ease: PAPER_EASE }}
          style={{ overflow: 'hidden' }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export interface MotionModalProps {
  readonly onClose: () => void
  readonly disableBackdropClose?: boolean
  readonly children: ReactNode
}

/** 居中纸笺弹窗（需配合外层 AnimatePresence 实现退场动画） */
export function MotionModal({ onClose, disableBackdropClose, children }: MotionModalProps) {
  return (
    <motion.div
      className="overlay-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2, ease: PAPER_EASE }}
      onClick={() => {
        if (!disableBackdropClose) onClose()
      }}
    >
      <motion.div
        className="modal-panel"
        initial={{ opacity: 0, y: 8, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 6, scale: 0.985 }}
        transition={{ duration: 0.22, ease: PAPER_EASE }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </motion.div>
    </motion.div>
  )
}

export interface MotionDrawerProps {
  readonly onClose: () => void
  readonly children: ReactNode
}

/** 右侧滑出纸笺抽屉（需配合外层 AnimatePresence 实现退场动画） */
export function MotionDrawer({ onClose, children }: MotionDrawerProps) {
  return (
    <motion.div
      className="overlay-backdrop drawer-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22, ease: PAPER_EASE }}
      onClick={onClose}
    >
      <motion.div
        className="drawer-panel"
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ duration: 0.28, ease: PAPER_EASE }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </motion.div>
    </motion.div>
  )
}

export interface PaperTooltipProps {
  readonly label: string
  readonly align?: 'center' | 'right'
  readonly children: ReactNode
}

/** 顶栏精致古典小字提示签（鼠标移入柔和淡出） */
export function PaperTooltip({ label, align = 'center', children }: PaperTooltipProps) {
  const [hovered, setHovered] = useState(false)
  return (
    <span
      className="paper-tip-wrap"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
    >
      {children}
      <AnimatePresence>
        {hovered && (
          <motion.span
            role="tooltip"
            className={`paper-tip-bubble ${align === 'right' ? 'align-right' : ''}`}
            initial={{ opacity: 0, y: -3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -2 }}
            transition={{ duration: 0.18, ease: PAPER_EASE }}
          >
            {label}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  )
}
