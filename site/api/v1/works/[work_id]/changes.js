import {readWorld} from '../../../../world-store.js'
import {handlerFor} from '../../../../works.js'

export default handlerFor('changes',readWorld)
