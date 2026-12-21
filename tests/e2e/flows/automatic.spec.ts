import { test, expect } from '@playwright/test'
import { ExternalRequestMonitor, PHONE, TV, createLobby, joinAs, localPath, openRole } from '../support/lobby'

test('[mode:classic][scn:automatic][scn:no-leak] Automatic PC keyboard, private answer and podium without a presenter', async ({ browser, baseURL }) => {
  const net = new ExternalRequestMonitor(baseURL!)
  const pc = await openRole(browser,TV,net)
  const phone = await openRole(browser,PHONE,net)
  try {
    const h=pc.page, p=phone.page
    const frames: string[]=[]
    h.on('websocket', ws=>ws.on('framereceived', f=>frames.push(String(f.payload))))
    const lobby=await createLobby(h)
    await joinAs(p,localPath(lobby.joinUrl),'Ada')
    await h.getByTestId('setup-tag').selectOption('proverbi')
    await h.getByTestId('setup-auto').check()
    await expect(h.getByTestId('setup-start')).toBeEnabled()
    await h.getByRole('heading',{name:'Configura la partita'}).click()
    await h.keyboard.press('Alt+Enter')
    await expect(h.getByTestId('automatic-pc')).toBeVisible()
    await expect(h.locator('.round-frame')).toBeVisible()
    await h.keyboard.press('Space')
    await expect(h.getByRole('button',{name:/Riprendi/})).toBeVisible()
    await h.keyboard.press('Control+s')
    await expect(h.getByText(/Salvata alle/)).toBeVisible()
    await h.reload()
    await expect(h.getByRole('button',{name:/Riprendi/})).toBeVisible()
    await h.keyboard.press('Space')
    await p.getByTestId('player-solve').click()
    await p.getByLabel('La tua soluzione').fill('chi dorme non piglia pesci')
    expect(frames.join('')).not.toContain('CHI DORME NON PIGLIA PESCI')
    await p.getByText('Invia soluzione',{exact:true}).click()
    await expect(p.getByTestId('player-winner')).toBeVisible()
    await expect(h.getByTestId('final-result')).toContainText('Ada',{timeout:10000})
    await expect(p.getByTestId('final-result')).toContainText('Ada')
    if (process.env.E2E_SHOTS) await h.screenshot({ path: `${process.env.E2E_SHOTS}/podium-automatic-classic.png` })
    expect(net.external).toEqual([])
  } finally { await Promise.all([pc.context.close(),phone.context.close()]) }
})

test('Automatic PC follows two different rows to the podium', async ({browser}) => {
  const pc = await openRole(browser,TV)
  const phone = await openRole(browser,PHONE)
  try {
    const h=pc.page, p=phone.page
    const id = (key: string) => h.getByTestId(key)
    const lobby=await createLobby(h)
    await joinAs(p,localPath(lobby.joinUrl),'Ada')
    await id('setup-auto').check()
    await id('setup-sequence').check()
    await expect(id('setup-start')).toBeDisabled()
    await id('evening-plan').locator('summary').click()
    await h.getByRole('button',{name:/Partita veloce/}).click()
    await expect(id('plan-row')).toHaveCount(5)
    await h.getByRole('button',{name:'Nuova scaletta'}).click()
    await id('setup-tag').selectOption('proverbi')
    await id('plan-add').click()
    await id('setup-mode').selectOption('flash')
    await id('plan-add').click()
    await id('plan-repeat').check()
    await id('setup-start').click()
    await expect(id('automatic-pc')).toBeVisible()
    for (let i=0;i<2;i++) {
      await p.getByTestId('player-solve').click({timeout:12000})
      await p.getByLabel('La tua soluzione').fill('chi dorme non piglia pesci')
      await p.getByText('Invia soluzione',{exact:true}).click()
      await expect(p.getByTestId('player-winner')).toBeVisible()
      if (!i) await expect(p.getByTestId('player-winner')).toBeHidden({timeout:10000})
    }
    await expect(id('final-result')).toContainText('Ada',{timeout:10000})
  } finally { await Promise.all([pc.context.close(),phone.context.close()]) }
})
