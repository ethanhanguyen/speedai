// The scan entry page: one server component handing off to the client wizard.
import { Wizard } from "../../components/Wizard";

export default function ScanPage(): React.ReactElement {
  return (
    <main className="print-page mx-auto max-w-3xl px-6 py-12">
      <Wizard />
    </main>
  );
}
