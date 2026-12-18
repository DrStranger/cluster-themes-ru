import { Link } from 'react-router';
import { Empty } from '@/components/common';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <div className="pt-6">
      <div className="fig mb-2 text-[96px] !text-[var(--border)]">404</div>
      <Empty title="Такой страницы нет">
        Возможно, поездку удалили или адрес набран с ошибкой.
        <div className="mt-5">
          <Button asChild variant="outline">
            <Link to="/">К поездкам</Link>
          </Button>
        </div>
      </Empty>
    </div>
  );
}
