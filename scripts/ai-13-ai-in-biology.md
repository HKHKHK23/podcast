# AI 进了生物学，哪些能信，哪些还不能
> AlphaFold 猜蛋白质的形状有多准，又有哪几样它不管；读基因组的模型能帮你做什么；为什么最简单的加法能赢过复杂的模型；AI 设计的药走到哪一步了。3 道题一直留在这一集里，想答再点。
@show: AI 基础
@n: 13
@date: 2026-12-23
@A: 女声

## 几年的活，变成一会儿
A: 先看看走到哪儿了。上一集讲 AI 画画，是从一片随机的雪花点开始，一遍一遍擦，最后擦出一张脸，今天把它搬进实验室。前面讲过的那些毛病，练过头、乱猜、考题漏没漏，在这儿一样会碰上，而且错了更麻烦。
A: 先说最出名的那个，AlphaFold，谷歌的 DeepMind 做的。不过擦雪花那一招是它第三代才用上的，我们先从第二代说起。
A: 蛋白质是一长串氨基酸，它自己会叠成一个形状，形状不一样，干的活就不一样。以前要靠实验把一个形状测出来，得花上几个月，甚至好几年[1]。
A: 有个比赛专门考这个，给你一串氨基酸，让你猜它叠成什么样，答案是刚测出来还没公开的。你看，这就是没见过的题。二零二零年那一届，第一名就是 AlphaFold。它猜的主链位置，误差的中间水平还不到一个埃，第二名是二点八个埃[1]。
A: 埃是什么呢？是一个很小很小的长度单位。一个碳原子的宽度大概是一点四个埃，也就是说，在那次比赛里，它的误差多半还不到一个原子宽。后来 DeepMind 把两亿多个蛋白质都预测了一遍，放在网上，谁都能免费查[2]。

## 它是怎么猜的
A: 它怎么猜的呢？它先去找这个蛋白质的亲戚，就是别的生物身上长得差不多的序列，一条一条放在一起看。
A: 要是有两个位置隔得老远，可是一个变了，另一个也老跟着变，那它俩很可能是挨着的，因为一边变了，另一边得配合[1]。你看，这又是在看谁跟谁有关系，它用的也是注意力那一套。
A: 所以亲戚越少，它越没底。论文里就写了，找得到的亲戚少于三十条左右，准确度会明显往下掉[1]。这跟第五集讲的一样，它见得少的，就答不好。

## 它会告诉你，它有几成把握
A: 它有一点比聊天机器人强，它会给每一个位置打个把握分，满分一百。九十分以上，一般很准。不到五十分，就别当真了，有可能那一段本来就是软的，没有固定的形状，也有可能是它线索不够[3]。
A: 这里有个坑，考试和做实验都容易踩。每一块的分数都很高，不等于这几块之间的位置也对。块和块怎么摆，要去看另一张图，名字是 PAE[13]。
A: 再说第三代，就是用上了擦雪花的那一代，它还能把蛋白质跟药、跟 DNA 放在一起猜。可是毛病也跟着来了，论文自己说，它会在本来没有形状的地方，画出一个像模像样的形状，这就是第六集讲的幻觉。他们想办法压下去了不少，剩下的，把握分通常也很低[4]，所以还是先看分数。

## 哪几样，它不管
A: 那有了它，是不是就不用做实验了？当然不是。拿大家用得最多的第二代来说，有三样它不管。第一样，它给你一张照片，不给你一段录像，蛋白质在细胞里是活动的，会变形，它默认只给一个样子[5]。
A: 第二样，它看不见旁边那些不是蛋白质的东西，药、离子、DNA、细胞膜，它都不知道。第三样最容易弄错，你把序列里的一个氨基酸换掉，再让它猜一遍，它画出来的往往差不多，因为它对单个的突变本来就不敏感[5]。
A: 所以你要是看到有人说，我用 AlphaFold 跑了一下，突变前后形状没变，说明这个突变没影响。你就知道，这句话站不住。

? 有人用第二代 AlphaFold 预测了突变前后的结构，两张图几乎一样，能得出什么？
- 能说明这个突变对蛋白质没有影响
- 能说明这个突变只影响别的蛋白质
+ 说明不了什么，它对单个突变不敏感
= 第二代 AlphaFold 本来就不是为判断点突变设计的，图一样很可能只是它没看出来。要知道有没有影响，得用专门的方法，最后靠实验。

## 把基因组当文章读
A: 说完蛋白质，说 DNA。有个模型叫 Evo 二，做法你一听就懂，它把 DNA 当成文章，读过的字母有九万亿，练的就是猜下一个字母[6]。跟第一集的线粒体是细胞的动力工厂，是同一个办法。
A: 光靠这么猜，它就能帮着判断一个突变要不要紧[6]。道理也不难，一个地方要是几乎所有生物都不敢改动，你偏偏改动了，它就会觉得这句话特别不通顺。
A: 还有一个叫 AlphaGenome，谷歌做的，二零二六年初登在自然杂志上。你给它一段 DNA，最长一百万个字母，它告诉你这儿的基因大概开多大，从哪儿剪接。换一个字母再算一遍，两次一比，就知道这个突变可能动了什么[7]。
A: 它有用的地方在哪儿？人的基因组里，真正写成蛋白质的只有百分之二左右，剩下那一大片以前很难看懂[8]。它就是帮你在那一大片里，先挑出几个最值得做实验的。
A: 可谷歌二零二五年刚推出它的时候就写明白了，离得太远的开关，比如隔了十万个字母以上的，它还抓不好。它也不是拿来给个人算命的，不能看着你的基因组说你会得什么病，更不能直接给病人用[8]。

## 一盆凉水
A: 接下来这个研究，我觉得你最该记住。二零二五年，有人把七个深度学习的模型放在一起考，其中五个是那种很大的基础模型。题目是把细胞里的一两个基因关掉或者调高，猜别的基因会怎么变[9]。
A: 跟它们比的对手特别寒酸，比如同时动两个基因的时候，就把单独动每一个的变化加起来，小学生的加法。你猜谁赢了？（停）七个模型，没有一个赢过这些简单的办法[9]。
A: 这不是说大模型没用，这只是一种任务，也只是二零二五年的那几个模型。可它教了我们一句特别好用的话，别光问它有多准，要问它比最笨的办法准多少。

? 一篇论文说，他们的大模型预测基因变化“非常准”，你最该先去找哪一项？
+ 跟最简单的办法比，它到底多准了多少
- 模型的参数有多少，用了多少块显卡
- 这篇论文登在什么杂志，有多少人引用
= 没有和简单办法对比，“准”就没有意义。二零二五年有研究发现，七个深度学习模型都没赢过简单的基准。

## 它学的是谁的数据
A: 第三集那个看胸片的 AI 还记得吧，换家医院成绩就掉一截。生物里有个更大的同类问题。二零一九年有人数过，全世界找基因和疾病关系的研究里，参加的人有将近八成是欧洲血统，可欧洲血统只占世界人口的百分之十六[10]。
A: 后果是什么呢？他们拿身高、血检这类十七个指标试过，用欧洲血统的数据去预测别人。跟预测欧洲血统的人比，用到东亚血统的人身上，准确度平均只剩四成，用到非洲血统的人身上，只剩两成左右[10]。
A: 这不是算法有偏心，是它没见过。所以看到一个很准的健康预测，你先问一句，参加研究的人里，有没有像我这样的人？

## AI 设计的药，走到哪儿了
A: 最后说说药。有个治肺纤维化的药，名字是 rentosertib，下手的目标是 AI 找的，分子也是 AI 设计的，从开始找目标到定下候选的分子，一共用了十八个月[11]。
A: 二零二五年公布了一次小规模的人体试验，七十一个病人，打算吃十二个星期，主要看安不安全，肺活量是顺带测的。每天吃一次六十毫克的那组，平均多了九十八毫升，安慰剂那组少了二十毫升[11]。
A: 听着真不错，可是你现在会挑毛病了。吃得最少的那组，反而比安慰剂那组还多掉了几毫升[11]。而且每一组只有十七八个人，都在中国，时间也短。
A: 所以还得接着试。做这个药的公司说，二零二六年七月启动了更大的三期试验，打算招三百二十个人，看一整年。宣布这个试验的时候，还没有哪个国家批准它上市[12]。
A: 你看出来没有，至少在这个例子里，AI 省掉的是前面找东西的时间，后面在人身上一步一步试，一步都没省掉。它把猜的部分变快了，证明的部分还得老老实实做。

? 关于 AI 设计的药，下面哪种说法最符合目前的情况？
- AI 设计过的分子，可以跳过人体试验
+ 前期找分子变快了，人体试验还得照做
- 小规模试验有效，就等于已经可以上市
= AI 缩短的是找靶点和设计分子的时间。安全不安全、有没有用，仍然要靠一期一期的临床试验来回答。

## 以后看到，就问这三句
A: 那以后组会上、面试的时候，碰到有人讲 AI 加生物，你问三句就够专业了。一问它是拿什么人、什么细胞的数据教出来的。二问跟最简单的办法比过没有。最后问一句，有没有真的做实验验证过。
A: 自己用也是一样。让它帮你缩小范围，从一万个候选里挑出二十个，很划算。让它替你下结论，还不行。

## 顺一遍
A: 好，顺一遍，你先自己在心里说。第二代 AlphaFold 有哪三样不管？（停）蛋白质怎么动，旁边的药和离子，还有单个突变有没有影响。
A: 那七个模型没赢过谁？（停）没赢过最简单的办法，比如加法。所以要问，比最笨的办法准多少。碰到 AI 加生物，问哪三句？（停）拿什么数据教的，跟简单的办法比过没有，有没有实验验证。
A: 哪天有空，你也讲一遍，用语音发到项目聊天，Claude 帮你挑错。还剩最后一集，我们不讲新东西了，从你按下回车开始，把前面讲过的主线走一遍，再拿最近三集考考你，看看你能不能抢在我前面说出来。咱们下一集见。

! 不看稿讲一遍：假装在面试，有人问你怎么看 AlphaFold，说清它能做什么、有哪三样不管，再说说你会问哪三句话。

## 来源
- [1] Jumper 等，Highly accurate protein structure prediction with AlphaFold | 2021-07-15 | https://pmc.ncbi.nlm.nih.gov/articles/PMC8371605/ | 论文，CASP14 主链误差中位数 0.96 Å，第二名 2.8 Å
- [2] AlphaFold 蛋白质结构数据库首页 | 2026-12-21 | https://alphafold.ebi.ac.uk/ | 官方数据库，日期为所读页面的抓取日
- [3] EMBL-EBI 培训：pLDDT: Understanding local confidence | 2026-12-21 | https://www.ebi.ac.uk/training/online/courses/alphafold/inputs-and-outputs/evaluating-alphafolds-predicted-structures-using-confidence-scores/plddt-understanding-local-confidence | 官方培训，日期为所读页面的抓取日
- [4] Abramson 等，Accurate structure prediction of biomolecular interactions with AlphaFold 3 | 2024-05-08 | https://pmc.ncbi.nlm.nih.gov/articles/PMC11168924/ | 论文
- [5] EMBL-EBI 培训：Strengths and limitations of AlphaFold 2 | 2026-12-20 | https://www.ebi.ac.uk/training/online/courses/alphafold/an-introductory-guide-to-its-strengths-and-limitations/strengths-and-limitations-of-alphafold | 官方培训，日期为所读页面的抓取日
- [6] Brixi 等，Genome modelling and design across all domains of life with Evo 2 | 2026-03-04 | https://pubmed.ncbi.nlm.nih.gov/41781614/ | 论文
- [7] Avsec 等，Advancing regulatory variant effect prediction with AlphaGenome | 2026-01 | https://doi.org/10.1038/s41586-025-10014-0 | 论文，Nature 649 卷
- [8] Google DeepMind：AlphaGenome: AI for better understanding the genome | 2025-06-25 | https://deepmind.google/blog/alphagenome-ai-for-better-understanding-the-genome/ | 官方文章，限制一节
- [9] Ahlmann-Eltze 等，Deep-learning-based gene perturbation effect prediction does not yet outperform simple linear baselines | 2025-08-04 | https://pmc.ncbi.nlm.nih.gov/articles/PMC12328236/ | 论文，Nature Methods
- [10] Martin 等，Clinical use of current polygenic risk scores may exacerbate health disparities | 2019-03-29 | https://pmc.ncbi.nlm.nih.gov/articles/PMC6563838/ | 论文，东亚低 2.5 倍、非洲低 4.9 倍（作者稿）
- [11] Xu 等，A generative AI-discovered TNIK inhibitor for idiopathic pulmonary fibrosis: a randomized phase 2a trial | 2025-06-03 | https://pmc.ncbi.nlm.nih.gov/articles/PMC12353801/ | 论文，Nature Medicine
- [12] Insilico Medicine：Insilico Initiates Phase III Clinical Trial for Rentosertib | 2026-07-07 | https://www.prnewswire.com/news-releases/insilico-initiates-phase-iii-clinical-trial-for-rentosertib-its-ai-empowered-tnik-inhibitor-for-idiopathic-pulmonary-fibrosis-302819553.html | 公司公告
- [13] EMBL-EBI 培训：PAE: A measure of global confidence in AlphaFold predictions | 2026-12-23 | https://www.ebi.ac.uk/training/online/courses/alphafold/inputs-and-outputs/evaluating-alphafolds-predicted-structures-using-confidence-scores/pae-a-measure-of-global-confidence-in-alphafold-predictions | 官方培训，日期为查阅日
