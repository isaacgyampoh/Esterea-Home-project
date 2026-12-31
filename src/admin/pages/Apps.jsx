import InstallOptions from '../../install/InstallOptions'
import { PageHeader } from '../ui/Layout'

export default function Apps() {
  return (
    <div>
      <PageHeader title="Apps & Install" subtitle="Esterea POS for the tills, and the admin app for phones and tablets" />
      <InstallOptions />
      <p style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 16 }}>
        Share <b>estereahome.com/install</b> with staff to set up their own devices.
      </p>
    </div>
  )
}
