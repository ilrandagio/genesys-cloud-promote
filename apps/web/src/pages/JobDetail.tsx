import { Alert, Space } from 'antd';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import JobView from '../components/JobView';

export default function JobDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  /** Errore dal login di esecuzione sul target (ritorno da Genesys) */
  const execError = params.get('execError');
  if (!id) return null;
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {execError && (
        <Alert
          type="error"
          showIcon
          closable
          message="Esecuzione non avviata"
          description={execError}
          onClose={() => setParams({}, { replace: true })}
        />
      )}
      <JobView key={id} id={id} onApplied={(applyId) => navigate(`/jobs/${applyId}`)} />
    </Space>
  );
}
