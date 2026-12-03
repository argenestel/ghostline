import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react'
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui'
import { MantineProvider } from '@mantine/core'
import { Notifications } from '@mantine/notifications'
import '@mantine/core/styles.css'
import '@mantine/notifications/styles.css'
import '@solana/wallet-adapter-react-ui/styles.css'
import './index.css'
import App from './App.tsx'
import { RPC_URL } from './config'
import { cssVariablesResolver, theme } from './theme'

// Wallets are discovered through the Wallet Standard (Phantom, Solflare, Backpack, Jupiter, …), so no adapter list is needed.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="dark" forceColorScheme="dark">
      <ConnectionProvider endpoint={RPC_URL} config={{ commitment: 'confirmed', disableRetryOnRateLimit: true }}>
        <WalletProvider wallets={[]} autoConnect>
          <WalletModalProvider>
            <App />
          </WalletModalProvider>
        </WalletProvider>
      </ConnectionProvider>
      <Notifications position="bottom-right" containerWidth={350} className="shroud-notifications" />
    </MantineProvider>
  </StrictMode>,
)
