import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createServer } from 'vite'

test('QuestionRenderer click B updates selected state and Save Answer payload', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:5173/',
  })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
  globalThis.HTMLElement = dom.window.HTMLElement
  globalThis.MouseEvent = dom.window.MouseEvent

  const duplicateKeyWarnings = []
  const originalConsoleError = console.error
  console.error = (...args) => {
    const text = args.map((item) => String(item)).join(' ')
    if (text.includes('same key')) duplicateKeyWarnings.push(text)
  }

  const vite = await createServer({
    root: new URL('..', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'),
    logLevel: 'silent',
    server: { middlewareMode: true },
  })

  try {
    const { default: QuestionRenderer } = await vite.ssrLoadModule('/src/modules/assessments/components/QuestionRenderer.jsx')
    const root = createRoot(document.getElementById('root'))
    const saves = []

    function Harness() {
      const [value, setValue] = React.useState({ selectedOptionIds: [] })
      const item = {
        assessmentQuestionId: '787',
        assessmentQuestionDocumentId: 'ptcpyxkb9rg8vi1j81zeb1nd',
        question: {
          type: 'single_choice',
          options: [
            { id: 4536, documentId: 'g3h9lhzwpyouzxupr8rxuv57', label: 'A', value: 'A' },
            { id: 4537, documentId: 'lr1uvctmwxslg3h0rtw9a7mser', label: 'B', value: 'B' },
            { id: 4538, documentId: 'yhexfztvnj3369igt17mgdrb', label: 'C', value: 'C' },
            { id: 4539, documentId: 'ia9wjck06yv6w785rf53ofd0', label: 'D', value: 'D' },
          ],
        },
      }
      const onChange = (next) => {
        setValue(next)
        saves.push({
          assessmentQuestionId: item.assessmentQuestionId,
          assessmentQuestionDocumentId: item.assessmentQuestionDocumentId,
          answerData: next,
        })
      }
      return React.createElement(QuestionRenderer, { item, value, disabled: false, onChange })
    }

    await act(async () => {
      root.render(React.createElement(Harness))
    })

    const optionButtons = Array.from(document.querySelectorAll('.assessment-runner-option-card'))
    assert.equal(optionButtons.length, 4)
    await act(async () => {
      optionButtons[1].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })

    assert.equal(document.querySelectorAll('.assessment-runner-option-card.is-selected').length, 1)
    assert.equal(saves.at(-1).assessmentQuestionId, '787')
    assert.deepEqual(saves.at(-1).answerData.selectedOptionIds, ['4537'])

    await act(async () => {
      optionButtons[2].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
    assert.equal(document.querySelectorAll('.assessment-runner-option-card.is-selected').length, 1)
    assert.equal(document.querySelectorAll('.assessment-runner-option-card.is-selected')[0].textContent.includes('C'), true)
    assert.deepEqual(saves.at(-1).answerData.selectedOptionIds, ['4538'])

    await act(async () => {
      root.render(React.createElement(QuestionRenderer, {
        item: {
          assessmentQuestionId: '787',
          assessmentQuestionDocumentId: 'ptcpyxkb9rg8vi1j81zeb1nd',
          question: {
            type: 'single_choice',
            options: [
              { id: 4536, documentId: 'g3h9lhzwpyouzxupr8rxuv57', label: 'A', value: 'A' },
              { id: 4537, documentId: 'lr1uvctmwxslg3h0rtw9a7mser', label: 'B', value: 'B' },
              { id: 4538, documentId: 'yhexfztvnj3369igt17mgdrb', label: 'C', value: 'C' },
              { id: 4539, documentId: 'ia9wjck06yv6w785rf53ofd0', label: 'D', value: 'D' },
            ],
          },
        },
        value: { selectedOptionIds: [4537] },
        disabled: false,
        onChange: () => {},
      }))
    })

    assert.equal(document.querySelectorAll('.assessment-runner-option-card.is-selected').length, 1)
    assert.equal(document.querySelectorAll('.assessment-runner-option-card.is-selected')[0].textContent.includes('B'), true)
    assert.deepEqual(duplicateKeyWarnings, [])

    await act(async () => {
      root.unmount()
    })
  } finally {
    await vite.close()
    console.error = originalConsoleError
  }
})
