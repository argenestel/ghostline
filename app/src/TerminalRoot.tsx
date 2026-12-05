import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react'
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui'
import { Theme } from '@radix-ui/themes'
import { createPortal } from 'react-dom'
import { Toaster } from 'sonner'
import { errText } from './format'
import { notifications } from './notifications'
import '@radix-ui/themes/styles.css'
import '@solana/wallet-adapter-react-ui/styles.css'
import './index.css'
import App from './App'
import { RPC_URL } from './config'
import { CONNECTION_CONFIG } from './rpc'
import { useMobileLayout } from './hooks/useMobileLayout'

// Wallets are discovered through the Wallet Standard.
export default function TerminalRoot() {
  const mobile = useMobileLayout()
  return (
    <Theme appearance="dark" grayColor="sand" accentColor="gray" radius="small" scaling="100%">
      <ConnectionProvider endpoint={RPC_URL} config={CONNECTION_CONFIG}>
        <WalletProvider wallets={[]} autoConnect onError={(error) => notifications.show({ title: 'Wallet', message: errText(error), color: 'short', autoClose: 6000 })}>
          <WalletModalProvider>
            <App />
          </WalletModalProvider>
        </WalletProvider>
      </ConnectionProvider>
      {createPortal(
        <Theme asChild hasBackground={false}>
          <div className="toast-portal"><Toaster theme="dark" position={mobile ? 'top-center' : 'bottom-right'} /></div>
        </Theme>, document.body,
      )}
    </Theme>
  )
}
