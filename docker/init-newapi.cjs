/* Initialize the gateway administrator through its supported first-start API. */
const { NEWAPI_ADMIN_BASE_URL, NEWAPI_ADMIN_USERNAME, NEWAPI_ADMIN_PASSWORD } = process.env

async function bootstrap() {
  const url = new URL('/api/setup', NEWAPI_ADMIN_BASE_URL)
  const current = await fetch(url, { signal: AbortSignal.timeout(10000) })
  const state = await current.json()
  if (!current.ok || !state.success || typeof state.data?.status !== 'boolean')
    throw new Error('Could not read new-api setup state')
  if (state.data.status) {
    console.log('new-api is already initialized')
    return
  }
  if (state.data.root_init)
    throw new Error('Finish new-api setup with the existing administrator in the console')
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: NEWAPI_ADMIN_USERNAME,
      password: NEWAPI_ADMIN_PASSWORD,
      confirmPassword: NEWAPI_ADMIN_PASSWORD,
      SelfUseModeEnabled: false,
      DemoSiteEnabled: false,
    }),
    signal: AbortSignal.timeout(10000),
  })
  const result = await response.json()
  if (!response.ok || !result.success)
    throw new Error('new-api setup failed. Check the administrator settings and gateway logs.')
  console.log('new-api administrator initialized')
}

bootstrap().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
