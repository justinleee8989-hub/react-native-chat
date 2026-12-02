import { useLocalSearchParams } from 'expo-router'
import MessageReportScreen from '@/features/im/messages/MessageReportScreen'

export default function ReportRoute () {
  const { id, messageID } = useLocalSearchParams<{ id: string, messageID: string }>()
  return <MessageReportScreen id={id} messageID={messageID} />
}
