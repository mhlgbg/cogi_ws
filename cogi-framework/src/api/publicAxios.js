import axios from 'axios'
import { resolveApiBaseUrl } from '../utils/apiBaseUrl'

const publicApiBaseUrl = resolveApiBaseUrl()

const publicApi = axios.create({
  baseURL: publicApiBaseUrl,
  headers: {
    'Content-Type': 'application/json',
  },
})

export default publicApi