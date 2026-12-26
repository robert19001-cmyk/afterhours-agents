import {readPublicWorld} from '../../../world-store.js'
import {handlerFor} from '../../../works.js'

export default handlerFor('snapshot',readPublicWorld)
