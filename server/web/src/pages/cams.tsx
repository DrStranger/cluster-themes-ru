import { ExternalLink } from 'lucide-react';
import { Empty, PageHeader } from '@/components/common';
import { Button } from '@/components/ui/button';

// «Камеры» moves here in the next step; until then its page is the old one (/cams), which works as before.
export default function CamsPage() {
  return (
    <>
      <PageHeader kicker="Дорога" title="Камеры" sub="База камер для машины: страны, источники, отметки, пакеты" />
      <Empty title="Камеры пока на прежней странице">
        Новый вид для этого раздела будет следующим шагом. Всё работает на прежней странице.
        <div className="mt-5">
          <Button asChild>
            <a href="/cams">
              Открыть «Камеры» <ExternalLink />
            </a>
          </Button>
        </div>
      </Empty>
    </>
  );
}
