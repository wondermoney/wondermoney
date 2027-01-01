const mockSetShown = jest.fn()
const mockNativeModule = jest.fn()
jest.mock('expo', () => ({ requireOptionalNativeModule: (name: string) => mockNativeModule(name) }))

// The module is looked up when the file loads.
function load(native: unknown) {
  mockNativeModule.mockReset().mockReturnValue(native)
  let loaded: typeof import('./app-switcher-picture')
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('./app-switcher-picture')
  })
  return loaded!
}

it('tells Android whether the app switcher may show the page', () => {
  const { showPageInAppSwitcher } = load({ setShown: mockSetShown })
  expect(mockNativeModule).toHaveBeenCalledWith('AppSwitcherPicture')
  showPageInAppSwitcher(false)
  showPageInAppSwitcher(true)
  expect(mockSetShown.mock.calls).toEqual([[false], [true]])
})

it('does nothing on iOS or in a build without the module', () => {
  const { showPageInAppSwitcher } = load(null)
  expect(() => showPageInAppSwitcher(false)).not.toThrow()
})
