/**
 * Common concrete nouns and adjectives for <WordSearch>: the decoys around the real prompts, so
 * that the obvious subject of a photo (a beach, a church, a dog) is usually a word you can find,
 * and finding a word proves nothing. Written for this project; any word a prompt list also uses
 * is dropped when the lists are merged.
 */
const FILLER_TEXT = `
apple banana cherry grape lemon lime orange peach pear plum melon mango coconut pineapple
strawberry raspberry blueberry olive tomato potato carrot onion garlic pepper cucumber lettuce
cabbage corn bean pea pumpkin mushroom rice bread toast butter cheese egg milk cream yogurt honey
jam sugar salt flour pasta noodle soup salad sandwich burger pizza taco sausage bacon ham steak
chicken turkey fish shrimp crab lobster oyster sushi cake pie cookie biscuit muffin donut candy
chocolate caramel popcorn chips nut almond peanut cereal pancake waffle omelette curry stew
coffee tea juice soda water wine beer lemonade smoothie cocktail whisky
dog puppy cat kitten horse pony donkey cow calf bull sheep lamb goat pig chicken rooster duck
goose swan pigeon crow owl eagle hawk parrot penguin seagull flamingo peacock ostrich sparrow
robin fox wolf bear deer moose rabbit squirrel mouse rat hamster bat frog toad snake lizard
turtle tortoise crocodile alligator lion tiger leopard cheetah zebra giraffe elephant hippo
rhino camel monkey gorilla chimp panda koala kangaroo otter beaver badger hedgehog seal whale
dolphin shark octopus squid jellyfish starfish salmon trout goldfish bee wasp ant beetle
butterfly moth spider fly mosquito snail worm ladybug dragonfly grasshopper cricket
tree oak pine palm willow maple birch cedar bush hedge grass moss fern ivy vine leaf branch
root trunk bark flower rose tulip daisy lily sunflower orchid poppy lavender cactus bamboo
seed acorn pinecone thorn petal weed meadow field garden orchard vineyard forest jungle
woods park lawn
mountain hill valley canyon cliff cave volcano glacier iceberg lake river stream creek pond
waterfall spring ocean sea bay gulf beach shore coast island peninsula reef lagoon dune
swamp marsh plain prairie plateau ridge peak summit slope rock boulder pebble sand mud dust
soil clay snow rain hail sleet wind breeze cloud sky sun moon star planet comet horizon
street road lane avenue highway motorway bridge tunnel crossing roundabout sidewalk pavement
alley square plaza fountain statue monument tower clock steeple spire dome arch gate wall
fence railing staircase ladder elevator escalator platform station terminal airport runway
harbor port dock pier jetty lighthouse canal lock dam reservoir pipeline powerline pylon
windmill turbine chimney factory warehouse mill mine quarry farm barn stable silo greenhouse
shed garage workshop office bank shop store mall market bazaar bakery butcher pharmacy
library museum gallery theater cinema stadium arena gym pool court pitch track rink casino
hotel motel hostel inn cabin cottage villa mansion palace castle fort fortress tower temple
church chapel cathedral mosque synagogue shrine monastery abbey cemetery tomb pyramid
hospital clinic school college university prison courthouse embassy parliament city hall
apartment flat house hut tent igloo houseboat treehouse skyscraper bungalow terrace balcony
roof attic basement cellar kitchen bathroom bedroom hallway porch patio driveway yard
car taxi bus coach tram train subway metro truck lorry van jeep tractor bulldozer crane
forklift ambulance motorcycle scooter bicycle skateboard wheelchair stroller wagon cart
carriage sled sledge boat ship yacht ferry canoe kayak raft sailboat submarine tugboat
airplane jet helicopter glider balloon rocket spaceship satellite drone
door window curtain blind shutter carpet rug floor ceiling wall shelf cupboard cabinet
drawer wardrobe closet table desk chair stool bench sofa couch armchair bed pillow blanket
mattress sheet lamp candle chandelier lantern torch mirror frame picture painting poster
clock vase pot pan kettle teapot cup mug glass bottle jar can bowl plate dish saucer spoon
fork knife chopsticks tray basket bucket box crate barrel bag sack suitcase backpack purse
wallet umbrella key lock chain rope string wire cable hook nail screw bolt hammer saw drill
wrench shovel spade rake hoe axe hose ladder brush broom mop sponge soap towel toothbrush
comb razor scissors needle thread button zipper pin badge medal trophy ribbon flag banner
sign signpost billboard letter envelope stamp postcard parcel newspaper magazine book
notebook diary map globe compass calendar ticket coin note receipt card dice chess puzzle
toy doll teddy ball kite balloon whistle drum guitar piano violin trumpet flute harp
saxophone accordion microphone speaker radio television screen phone camera computer laptop
keyboard mouse printer battery bulb switch plug socket fan heater stove oven fridge freezer
toaster blender microwave sink tap shower bath toilet mirror bin
hat cap helmet hood scarf glove mitten coat jacket sweater jumper shirt blouse dress skirt
trousers jeans shorts suit tie belt sock shoe boot sandal slipper sneaker uniform apron
costume mask crown tiara veil wig glasses sunglasses watch ring necklace bracelet earring
umbrella raincoat swimsuit pajamas robe cape cloak armor shield sword spear bow arrow gun
cannon tank
face head hair eye ear nose mouth lip tooth tongue chin cheek neck shoulder arm elbow wrist
hand finger thumb nail chest back stomach hip leg knee ankle foot toe heel skin bone heart
brain blood beard mustache freckle smile frown tear
man woman boy girl child kid teenager adult grandmother grandfather mother father sister
brother aunt uncle cousin friend couple bride groom guest host waiter chef cook baker
farmer fisherman miner builder plumber painter driver pilot captain sailor nurse dentist
vet lawyer judge police officer firefighter guard porter cleaner gardener mechanic
engineer scientist student pupil professor writer poet singer dancer actor clown
magician juggler athlete runner swimmer cyclist climber skier surfer diver boxer
wrestler referee coach fan player goalkeeper jockey monk nun bishop pope emperor prince
princess duke lord lady servant maid butler shepherd hunter explorer astronaut
red orange yellow green blue purple pink brown black white grey silver gold beige navy
violet turquoise crimson scarlet maroon ivory
big small large little huge enormous short long wide narrow thick thin round square flat
steep sharp blunt smooth rough soft hard warm cool chilly freezing boiling damp soaked
sunny cloudy rainy windy snowy stormy foggy misty icy dusty muddy sandy rocky grassy leafy
shady sunny bright dim pale vivid shiny glossy dull matte striped spotted checked plain
fancy simple elegant shabby neat tidy cluttered crooked straight curved twisted tangled
open closed locked full half hollow solid liquid sticky slippery fluffy furry hairy bald
young elderly ancient antique vintage classic retro rustic shiny rusty dusty faded
painted carved woven knitted printed stitched polished
happy cheerful glad merry jolly sad gloomy grumpy angry calm relaxed nervous anxious
worried surprised shocked confused curious bored excited proud ashamed embarrassed
lonely friendly kind gentle rude polite funny silly serious clever wise foolish lazy busy
strong weak tall short fat skinny healthy sick hungry full thirsty sleepy awake asleep
alive dead quick quiet noisy loud silent still restless
early late first last next main local foreign public private famous ordinary normal
rare common cheap expensive costly precious valuable useful useless real fake true false
easy difficult simple complex safe risky wild gentle huge tiny distant nearby northern
southern eastern western central coastal inland upstream downstream uphill downhill
indoor outdoor overhead
morning noon afternoon evening dusk dawn twilight daytime nighttime today tomorrow
yesterday week month year decade century season january february march april may june
july august september october november december
football soccer tennis golf cricket baseball basketball volleyball rugby hockey boxing
skiing surfing sailing rowing swimming running cycling climbing hiking skating fishing
hunting chess bowling darts snooker
circle triangle rectangle star heart cross arrow line dot spiral wave zigzag grid pattern
stripe spot shape number letter word sentence story song poem joke riddle question answer
idea plan rule law game sport team club band choir orchestra army navy crew gang tribe
nation country state county village town city capital suburb district neighborhood
cardboard paper plastic metal iron steel copper bronze brass tin aluminium rubber leather
cotton wool silk linen nylon velvet lace denim concrete brick tile marble granite slate
cement asphalt tar oil gas petrol coal charcoal ash steam
noise sound music voice whisper shout scream laugh cry song tune beat rhythm melody bell
siren alarm horn buzz click bang crash splash pop ring
north south east west left right top bottom front back middle corner side inside outside
above below
anchor antenna anvil apron aquarium arcade archway armchair attic awning axle backyard
bagpipe bakery balloon bandage banjo banister barbell barge barometer barrack baton
battlement beacon beanbag beehive belfry bellows billiards binoculars birdcage birdhouse
blackboard blender blimp blossom boardwalk bobsled bonfire bookcase bookshelf bouquet
boulevard bracelet brazier briefcase broadsword brook buckle buggy bulldog bullhorn bumper
bunker buoy bureau cafe caravan carousel cartwheel cashier casket catapult cauldron
cello chalet chalk chariot checkpoint cheerleader chimes cliffside clocktower cobblestone
cockpit coffin colosseum column conveyor cornfield corral courtyard cradle crater crayon
crossroads crowbar crutch crystal cymbal dartboard deckchair dewdrop dial dinghy dumpster
dungeon dustpan easel eggshell embers engine escalator fairground farmhouse ferris wheel
fireplace fireworks fishbowl flagpole flashlight flipper floodlight flowerpot footbridge
footprint fountain freighter frost funnel gangway gargoyle garland gazebo geyser goblet
gondola gramophone graveyard gravel gutter hammock handrail hangar harpoon hatch haystack
headlight hearth helipad highchair hilltop hinge hourglass hubcap icicle incense inkwell
jukebox junkyard kennel keyhole kiln kiosk knapsack lamppost landmark lattice lawnmower
leash lifeboat lifeguard limousine locker loft logbook loudspeaker luggage mailbox mallet
manhole mantelpiece marina mast maze megaphone metronome milestone minaret mosaic
motorboat mural nest netting oar observatory obelisk orchestra outhouse paddle pagoda
pallet parachute parasol pavilion pebble pedal pendulum periscope pew pillar pinwheel
pitchfork placard planetarium plank playground plough podium pothole pottery pram
promenade propeller pulley pulpit puppet quarry quay quill quilt racetrack railway rampart
ranch rattle rowboat runway saddle sandcastle sandbag sawmill scaffolding scarecrow
scoreboard sculpture seashell seesaw shack shipyard shopfront shoreline signboard skylight
skyline slide slingshot snowman snowflake souk spotlight sprinkler stadium stagecoach
stalactite stall steamboat stepladder stethoscope stile stockade stopwatch storefront
streetlight sundial sunroof surfboard swing tableau tannery tapestry teacup telescope
thermometer throne tiller timber toadstool tollbooth tombstone totem towpath trailer
trampoline trapdoor treadmill trellis trench tricycle trolley trough trowel tugboat
turnstile turret typewriter underpass vending viaduct vineyard wagon walkway washboard
washline waterwheel weathervane wheelbarrow whirlpool windowsill windsock woodpile
workbench wreath zipline
amber bitter blazing blurry bouncy breezy brittle bumpy chunky clumsy crisp crunchy
cuddly curly dainty dazzling dense dreary drowsy dusky eager echoing fiery filthy flaky
flimsy fizzy fragrant frosty fuzzy giddy glassy gleaming glowing gooey gritty grubby
hazy hollow humid husky jagged jumbled knotted lanky leafy lumpy lush mellow mighty
misty moldy mossy murky musty nimble nippy oily orderly patchy peaceful pebbly perky
plump prickly puffy quaint ragged roaring rocky rugged rumbling rusted salty scruffy
sandy shabby shaggy shallow sheer shimmering silky sleek slender slimy slushy smoky
snug soggy sparkling speckled spiky spotless springy squeaky stale starry steamy sticky
stiff stony stormy sturdy sugary sunburnt swampy tangy tattered thorny towering tropic
twinkling velvety vibrant wavy waxy weary windswept wintry wobbly wooden woolly wrinkled
zesty
`;

/** The filler words, deduplicated. */
export const FILLER_WORDS: readonly string[] = [
  ...new Set(FILLER_TEXT.split(/\s+/).filter((w) => w.length > 0)),
];
