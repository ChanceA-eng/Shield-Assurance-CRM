import SectionLayout from '../../components/crm/SectionLayout';
import ClientMaterialsLibrary from '../../components/crm/ClientMaterialsLibrary';

export default function ClientMaterialsPage(): JSX.Element {
  return <SectionLayout title="Agency Tools · Client Materials">
    <ClientMaterialsLibrary />
  </SectionLayout>;
}
