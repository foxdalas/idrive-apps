"""Summarize selected state labels from two verified offline G4.1 resource exports."""
import argparse
import json
from pathlib import Path
import re
from scene_inventory import read_verified

DIGESTS = {
    16:'f10cf912f562fdf9794268468c10177e81365d41eb67c26c91327f448bbc6f51',
    17:'81386eef0a48c47b26c9f51ec3cd379af39c476d833f95ff934b1fd9cdd85f06',
}


def summarize(directory):
    labels, chunks = {}, []
    for index, digest in DIGESTS.items():
        data = read_verified(directory / f'display{index}.dat', digest)
        chunks.append(data)
        labels[index] = set(s.decode('ascii') for s in re.findall(rb'[ -~]{6,}', data))

    # One Map visibility label crosses the 3 MiB boundary between these exports.
    labels['both'] = {x.decode('ascii') for x in re.findall(rb'[ -~]{6,}', b''.join(chunks))}

    def children(index, prefix):
        return sorted(x[len(prefix):] for x in labels[index] if x.startswith(prefix))

    middle = 'RM_Middle.r.RM.r.RMMiddle_DriveScene.r.RM.'
    components = {}
    for component in ('Timeline','LaneGuiding','Widget','Map','SA'):
        stem='WS_DCSM_'+component+'.r.WS.'
        lock=stem+'DcsmLock.DCSM_'+component+'_Unlocked.r.'
        modes=children(17,lock)
        components[component]=dict(
            availability=children(17,stem+'Availability.DCSM_'+component+'_'),
            activability=children(17,stem+'Activability.DCSM_'+component+'_'),
            modes=modes, unlocks=children(17,'HmiDCSM_'+component+'_Unlock'),
            visibility=children(17,stem+'Visibility.DCSM_'+component+'_'),
            assets=children(17,stem+'LoadAssets.DCSM_'+component+'_'))
    right = {}
    for name in ('WidgetBBM','ListeBBM','SpracheingabeBBM','TafelBBM','BBBRM'):
        right[name]=children(16,'RightContent'+name+'__')
    return dict(
        components=components,rightProperties=right,
        widgetMarkers={name:any(name in label for label in labels['both']) for name in (
            'AppletID','StateID','currentICWidget','LT_State_IC_Widget','RightContentWidgetBBM')},
        logic={name:{axis:children('both',f'Logic_DCSM_{name}.r.Logic.{axis}.DCSM_{name}_Logic_')
                     for axis in ('Allowed','Unlocked','Shown')} for name in ('Map','Timeline','SA')},
        middleChoices=[x for x in children(17,middle+'R.RMMiddle_') if '.' not in x],
        junctionLock=children(17,'WS_DCSM_Map.r.WS.JunctionViewLock.DCSM_Map_Junction_'),
        latencyCheck=children(17,'WS_DCSM_SA.r.WS.LatencyCheck.'),
        latencyImage=children(17,'WS_DCSM_SA.r.WS.ShowLatencyErrorImage.DCSM_'),
        clusterEvents={name:children(16,'evDCSM_Cluster_'+name+'_')
                       for name in ('Map','Timeline','LaneGuiding','Widget','Popup','SA')},
        hudEvents=children(16,'evVs_SichtUndAbsichtHud_'),
        assistanceTimers=children(16,'evTimer_SA_'),
        assistanceLimits=children(17,'HmiSichtAbsicht_Get'),
        revContent=children(17,'WS_Rev.r.WS.Fading.Fading.r.Rev_FadeToFahren.Subelements.Subelements.Content.'),
        sourceDigests=DIGESTS, vehicleVerified=False,
        map=children(17, middle+'R.RMMiddle_Navi.With_Map.'),
        navigationOn=children(17,middle+'Navi_State.RM_Middle_Navi_On.r.RM_Middle_Navi_'),
        assistanceLock=children(17,middle+'SichtAbsichtLock.SA_DCSM_'),
        timelineLock=children(17, middle+'NaviLock.Navi_Unlocked.r.Timeline_'),
        lanes=children(16, 'POS_DCSM_LaneGuiding.r.DCSM_LaneGuiding_'),
        acc=children(17, 'Logic_LdmAcc.r.L.'),
        filterLabels={place:any(x.startswith('HmiAppletLDMAcc_StartBarCount'+place+'Filter:')
                                for x in labels[16]) for place in ('Ki','Hud')},
        panel=children(17, 'TS_DfeScenes.r.ScM.RightContent.RightContent.ActiveContent.'),
        panelLock=children(17, 'TS_Timers.r.Timers.DCSMContentTemporaryLock.DcsmTimers.RightContent.')
    )


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    print(json.dumps(summarize(parser.parse_args().directory),indent=2))
