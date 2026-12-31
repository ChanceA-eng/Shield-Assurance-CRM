import SectionLayout from '../../components/crm/SectionLayout';
import ClientMaterialsLibrary from '../../components/crm/ClientMaterialsLibrary';

export default function ClientMaterialsPage(): JSX.Element {
  return <SectionLayout title="Welcome Packets (WP)">
    <ClientMaterialsLibrary />
  </SectionLayout>;
}
