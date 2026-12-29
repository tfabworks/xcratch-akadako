const tap = require('tap');
const makeTestStorage = require('../fixtures/make-test-storage');
const VirtualMachine = require('../../src/virtual-machine');

const {test} = tap;

const makeSb3 = ({
    origin = null,
    stageCostumes = [],
    stageSounds = [],
    stageBlocks = {},
    stageComments = {},
    stageVariables = {},
    stageLists = {},
    stageBroadcasts = {},
    sprites = [],
    monitors = []
} = {}) => ({
    targets: [
        {
            isStage: true,
            name: 'Stage',
            variables: stageVariables,
            lists: stageLists,
            broadcasts: stageBroadcasts,
            blocks: stageBlocks,
            comments: stageComments,
            currentCostume: 0,
            costumes: stageCostumes.length > 0 ? stageCostumes : [
                {
                    name: 'backdrop1',
                    dataFormat: 'svg',
                    assetId: 'cd21514d0531fdffb22204e0ec5ed84a',
                    md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg',
                    rotationCenterX: 240,
                    rotationCenterY: 180
                }
            ],
            sounds: stageSounds,
            volume: 100,
            layerOrder: 0,
            tempo: 60,
            videoTransparency: 50,
            videoState: 'on',
            textToSpeechLanguage: null
        },
        ...sprites
    ],
    monitors,
    extensions: [],
    meta: Object.assign({
        semver: '3.0.0',
        vm: '0.2.0',
        agent: 'test'
    }, origin ? {origin} : {})
});

const makeSprite = ({
    name = 'Sprite1',
    layerOrder = 1,
    variables = {},
    lists = {},
    blocks = {},
    comments = {},
    costumes = [],
    sounds = []
} = {}) => ({
    isStage: false,
    name,
    variables,
    lists,
    broadcasts: {},
    blocks,
    comments,
    currentCostume: 0,
    costumes: costumes.length > 0 ? costumes : [
        {
            name: 'costume1',
            dataFormat: 'svg',
            assetId: 'cd21514d0531fdffb22204e0ec5ed84a',
            md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg',
            rotationCenterX: 0,
            rotationCenterY: 0
        }
    ],
    sounds,
    volume: 100,
    layerOrder,
    visible: true,
    x: 0,
    y: 0,
    size: 100,
    direction: 90,
    draggable: false,
    rotationStyle: 'all around'
});

const createVM = () => {
    const vm = new VirtualMachine();
    vm.attachStorage(makeTestStorage());
    return vm;
};

test('importProject merges sprites without clearing existing ones and updates sprite refs safely', t => {
    const vm = createVM();
    let projectChangedCount = 0;
    vm.runtime.on('PROJECT_CHANGED', () => {
        projectChangedCount++;
    });

    const baseProject = makeSb3({
        origin: 'base-origin',
        sprites: [
            makeSprite({
                name: 'Cat',
                layerOrder: 1,
                blocks: {
                    baseTouch: {
                        opcode: 'sensing_touchingobjectmenu',
                        next: null,
                        parent: null,
                        inputs: {},
                        fields: {
                            TOUCHINGOBJECTMENU: ['Cat', null]
                        },
                        shadow: true,
                        topLevel: false
                    }
                }
            })
        ]
    });

    const importedProject = makeSb3({
        origin: 'imported-origin',
        sprites: [
            makeSprite({
                name: 'Cat',
                layerOrder: 1,
                blocks: {
                    impTouch: {
                        opcode: 'sensing_touchingobjectmenu',
                        next: null,
                        parent: null,
                        inputs: {},
                        fields: {
                            TOUCHINGOBJECTMENU: ['Cat', null]
                        },
                        shadow: true,
                        topLevel: false
                    }
                }
            }),
            makeSprite({
                name: 'Dog',
                layerOrder: 2
            })
        ]
    });

    return vm.loadProject(baseProject)
        .then(() => {
            const cloneCounterBefore = vm.runtime._cloneCounter;
            return vm.importProject(importedProject).then(() => cloneCounterBefore);
        })
        .then(cloneCounterBefore => {
            const spriteNames = vm.runtime.targets.filter(target => target.isSprite()).map(target => target.getName());
            t.same(spriteNames, ['Cat', 'Cat2', 'Dog']);

            const existingCat = vm.runtime.getSpriteTargetByName('Cat');
            const importedCat = vm.runtime.getSpriteTargetByName('Cat2');
            t.equal(existingCat.blocks.getBlock('baseTouch').fields.TOUCHINGOBJECTMENU.value, 'Cat');
            t.equal(importedCat.blocks.getBlock('impTouch').fields.TOUCHINGOBJECTMENU.value, 'Cat2');

            // Origin preserved
            t.equal(vm.runtime.origin, 'base-origin');

            // Clone counter not decremented by cleaning up imported stage
            t.equal(vm.runtime._cloneCounter, cloneCounterBefore);

            // Emits PROJECT_CHANGED
            t.ok(projectChangedCount > 0);
            t.end();
        });
});

test('importProject merges stage backdrops, sounds, blocks (offset), and comments', t => {
    const vm = createVM();

    const baseProject = makeSb3({
        stageCostumes: [
            {
                name: 'backdrop1',
                dataFormat: 'svg',
                assetId: 'cd21514d0531fdffb22204e0ec5ed84a',
                md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg',
                rotationCenterX: 240,
                rotationCenterY: 180
            }
        ],
        stageBlocks: {
            b1: {
                opcode: 'event_whenflagclicked',
                next: null,
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 100,
                y: 50
            }
        },
        stageComments: {
            c1: {
                blockId: 'b1',
                x: 120,
                y: 50,
                width: 200,
                height: 200,
                minimized: false,
                text: 'Existing comment'
            }
        }
    });

    const importedProject = makeSb3({
        stageCostumes: [
            {
                name: 'backdrop1',
                dataFormat: 'svg',
                assetId: 'cd21514d0531fdffb22204e0ec5ed84a',
                md5ext: 'cd21514d0531fdffb22204e0ec5ed84a.svg',
                rotationCenterX: 240,
                rotationCenterY: 180
            }
        ],
        stageBlocks: {
            b1: {
                opcode: 'event_whenflagclicked',
                next: null,
                parent: null,
                inputs: {},
                fields: {},
                shadow: false,
                topLevel: true,
                x: 10,
                y: 20,
                comment: 'c1'
            }
        },
        stageComments: {
            c1: {
                blockId: 'b1',
                x: 30,
                y: 20,
                width: 200,
                height: 200,
                minimized: false,
                text: 'Imported comment'
            },
            c2: {
                blockId: null,
                x: 20,
                y: 200,
                width: 200,
                height: 100,
                minimized: false,
                text: 'Imported workspace comment'
            }
        }
    });

    return vm.loadProject(baseProject)
        .then(() => vm.importProject(importedProject))
        .then(() => {
            const stage = vm.runtime.getTargetForStage();
            t.same(stage.getCostumes().map(c => c.name), ['backdrop1', 'backdrop2']);

            const stageBlocks = Object.values(stage.blocks._blocks);
            t.equal(stageBlocks.length, 2);
            const existingBlock = stage.blocks.getBlock('b1');
            const importedBlock = stageBlocks.find(b => b.id !== 'b1');
            t.ok(existingBlock);
            t.ok(importedBlock);
            t.equal(existingBlock.x, 100);
            t.equal(importedBlock.x, 510); // maxX (100) + 400 + original x (10)

            const comments = Object.values(stage.comments);
            t.equal(comments.length, 3);
            const impBlockComment = comments.find(c => c.text === 'Imported comment');
            const impWorkspaceComment = comments.find(c => c.text === 'Imported workspace comment');
            t.equal(impBlockComment.blockId, importedBlock.id);
            t.equal(importedBlock.comment, impBlockComment.id);
            t.equal(impWorkspaceComment.blockId, null);
            t.equal(impWorkspaceComment.x, 520); // maxX (100) + 400 + original x (20)
            t.end();
        });
});

test('importProject reconciles global variables, ID collisions, broadcasts, local conflicts, and monitors', t => {
    const vm = createVM();

    const baseProject = makeSb3({
        stageVariables: {
            sharedVarId: ['score', 42],
            collisionId: ['alpha', 10]
        },
        stageLists: {
            sharedListId: ['items', ['a']]
        },
        stageBroadcasts: {
            existingBcId: 'go'
        },
        stageBlocks: {
            baseGoBc: {
                opcode: 'event_whenbroadcastreceived',
                next: null,
                parent: null,
                inputs: {},
                fields: {
                    BROADCAST_OPTION: ['go', 'existingBcId']
                },
                shadow: false,
                topLevel: true,
                x: 0,
                y: 0
            }
        },
        monitors: [
            {
                id: 'sharedVarId',
                mode: 'default',
                opcode: 'data_variable',
                params: {VARIABLE: 'score'},
                spriteName: null,
                value: 42,
                width: 0,
                height: 0,
                x: 5,
                y: 5,
                visible: true,
                sliderMin: 0,
                sliderMax: 100,
                isDiscrete: true
            }
        ]
    });

    const importedProject = makeSb3({
        stageVariables: {
            impScoreId: ['score', 999],
            collisionId: ['beta', 77]
        },
        stageLists: {
            impListId: ['items', ['b']]
        },
        stageBroadcasts: {
            impBcId: 'go',
            newBcId: 'win'
        },
        sprites: [
            makeSprite({
                name: 'Hero',
                variables: {
                    localConflictId: ['score', 5]
                },
                blocks: {
                    varRead: {
                        opcode: 'data_setvariableto',
                        next: null,
                        parent: null,
                        inputs: {
                            VALUE: [1, [10, '1']]
                        },
                        fields: {
                            VARIABLE: ['score', 'impScoreId']
                        },
                        shadow: false,
                        topLevel: true,
                        x: 0,
                        y: 0
                    },
                    betaRead: {
                        opcode: 'data_setvariableto',
                        next: null,
                        parent: null,
                        inputs: {
                            VALUE: [1, [10, '2']]
                        },
                        fields: {
                            VARIABLE: ['beta', 'collisionId']
                        },
                        shadow: false,
                        topLevel: true,
                        x: 0,
                        y: 50
                    },
                    localRead: {
                        opcode: 'data_setvariableto',
                        next: null,
                        parent: null,
                        inputs: {
                            VALUE: [1, [10, '3']]
                        },
                        fields: {
                            VARIABLE: ['score', 'localConflictId']
                        },
                        shadow: false,
                        topLevel: true,
                        x: 0,
                        y: 100
                    },
                    impGoBc: {
                        opcode: 'event_whenbroadcastreceived',
                        next: null,
                        parent: null,
                        inputs: {},
                        fields: {
                            BROADCAST_OPTION: ['go', 'impBcId']
                        },
                        shadow: false,
                        topLevel: true,
                        x: 0,
                        y: 150
                    },
                    impWinBc: {
                        opcode: 'event_whenbroadcastreceived',
                        next: null,
                        parent: null,
                        inputs: {},
                        fields: {
                            BROADCAST_OPTION: ['win', 'newBcId']
                        },
                        shadow: false,
                        topLevel: true,
                        x: 0,
                        y: 200
                    }
                }
            })
        ],
        monitors: [
            {
                id: 'impScoreId',
                mode: 'default',
                opcode: 'data_variable',
                params: {VARIABLE: 'score'},
                spriteName: null,
                value: 999,
                width: 0,
                height: 0,
                x: 50,
                y: 50,
                visible: false,
                sliderMin: 0,
                sliderMax: 100,
                isDiscrete: true
            },
            {
                id: 'collisionId',
                mode: 'default',
                opcode: 'data_variable',
                params: {VARIABLE: 'beta'},
                spriteName: null,
                value: 77,
                width: 0,
                height: 0,
                x: 10,
                y: 40,
                visible: true,
                sliderMin: 0,
                sliderMax: 100,
                isDiscrete: true
            }
        ]
    });

    return vm.loadProject(baseProject)
        .then(() => vm.importProject(importedProject))
        .then(() => {
            const stage = vm.runtime.getTargetForStage();
            const hero = vm.runtime.getSpriteTargetByName('Hero');

            // Existing global variable preserved
            t.equal(stage.variables.sharedVarId.name, 'score');
            t.equal(stage.variables.sharedVarId.value, 42);
            // Existing collision ID preserved
            t.equal(stage.variables.collisionId.name, 'alpha');
            t.equal(stage.variables.collisionId.value, 10);

            // Imported beta got a new ID
            const betaVar = stage.lookupVariableByNameAndType('beta', '');
            t.ok(betaVar);
            t.not(betaVar.id, 'collisionId');
            t.equal(betaVar.value, 77);

            // Imported blocks updated to point to merged score and re-IDed beta
            t.equal(hero.blocks.getBlock('varRead').fields.VARIABLE.id, 'sharedVarId');
            t.equal(hero.blocks.getBlock('betaRead').fields.VARIABLE.id, betaVar.id);

            // Local variable conflicting with global 'score' was renamed by fixUpVariableReferences
            const localVar = hero.variables.localConflictId;
            t.ok(localVar);
            t.not(localVar.name, 'score');
            t.equal(hero.blocks.getBlock('localRead').fields.VARIABLE.value, localVar.name);

            // Broadcasts merged without duplicating 'go'
            const goBc = stage.lookupBroadcastMsg(null, 'go');
            t.ok(goBc);
            t.equal(goBc.id, 'existingBcId');
            t.equal(hero.blocks.getBlock('impGoBc').fields.BROADCAST_OPTION.id, 'existingBcId');
            t.ok(stage.lookupBroadcastMsg(null, 'win'));

            // Existing monitor preserved, imported beta monitor added with new ID
            const monitorState = vm.runtime.getMonitorState();
            t.equal(monitorState.get('sharedVarId').visible, true);
            t.equal(monitorState.get('sharedVarId').value, 42);
            t.ok(monitorState.has(betaVar.id));
            t.equal(monitorState.get(betaVar.id).params.VARIABLE, 'beta');
            t.end();
        });
});
