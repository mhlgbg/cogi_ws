import api from '../../../api/axios'

export async function getDhcdMajorDictionary() {
  const response = await api.get('/survey/dhcd/major-dictionary')
  return response.data
}

export async function updateDhcdMajorDictionary({ revision, majors }) {
  const response = await api.put('/survey/dhcd/major-dictionary', {
    revision,
    majors,
  })
  return response.data
}

